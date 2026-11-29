import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function session(value: string | undefined, secret: string) {
  if (secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  const sign = (id: string) => createHmac('sha256', secret).update(id).digest('base64url');
  const [candidate, signature] = (value ?? '').split('.');
  if (candidate && signature && uuid.test(candidate)) {
    const expected = Buffer.from(sign(candidate));
    const actual = Buffer.from(signature);
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
      return { id: candidate, cookie: `${candidate}.${signature}` };
    }
  }
  const id = randomUUID();
  return { id, cookie: `${id}.${sign(id)}` };
}
