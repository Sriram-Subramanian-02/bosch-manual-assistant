import { getAuth } from '@/lib/auth';
import { toNextJsHandler } from 'better-auth/next-js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try {
    const handlers = toNextJsHandler(getAuth());
    return await (request.method === 'GET' ? handlers.GET(request) : handlers.POST(request));
  } catch {
    return Response.json({ message: 'Sign-in is temporarily unavailable. Please try again.' }, { status: 503 });
  }
}

export { handle as GET, handle as POST };
