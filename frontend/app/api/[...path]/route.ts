import { NextRequest, NextResponse } from 'next/server';
import { session } from '@/lib/session';
import { sameOrigin } from '@/lib/origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const limit = 3 * 1024 * 1024;
const allowed = /^(conversations(?:\/[0-9a-f-]{36}(?:\/messages)?)?|manuals(?:\/[a-z]+\/pages\/\d+)?|images\/[a-zA-Z0-9_.-]+)$/;

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  if (!allowed.test(path)) return NextResponse.json({ detail: 'Not found' }, { status: 404 });
  if (request.method !== 'GET' && !sameOrigin(request.headers.get('origin'), request.headers.get('host'))) {
    return NextResponse.json({ detail: 'Invalid request origin' }, { status: 403 });
  }
  const base = process.env.FASTAPI_URL;
  const key = process.env.API_PROXY_KEY;
  const secret = process.env.SESSION_SECRET;
  if (!base || !key || !secret) return NextResponse.json({ detail: 'The service has not been configured yet.' }, { status: 503 });
  try {
    const visitor = session(request.cookies.get('manual_session')?.value, secret);
    let body: Uint8Array | undefined;
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.length;
        if (size > limit) {
          await reader.cancel();
          return NextResponse.json({ detail: 'Images must be 2 MB or smaller.' }, { status: 413 });
        }
        chunks.push(next.value);
      }
      body = Buffer.concat(chunks);
    }
    const result = await fetch(`${base.replace(/\/$/, '')}/${path}`, {
      method: request.method,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key, 'X-Session-ID': visitor.id },
      body: body as BodyInit | undefined, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(240_000),
    });
    const response = new NextResponse(result.body, { status: result.status, headers: {
      'Content-Type': result.headers.get('content-type') || 'application/json',
      'Cache-Control': result.headers.get('cache-control') || 'no-store',
      ...(result.headers.get('x-page-count') ? { 'X-Page-Count': result.headers.get('x-page-count')! } : {}),
    } });
    response.cookies.set('manual_session', visitor.cookie, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30,
    });
    return response;
  } catch {
    return NextResponse.json({ detail: 'Could not reach the answer service. Please try again.' }, { status: 503 });
  }
}

export { proxy as GET, proxy as POST, proxy as DELETE };
