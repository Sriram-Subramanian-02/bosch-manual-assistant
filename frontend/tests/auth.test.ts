import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { makeSignature } from 'better-auth/crypto';
import { authOptions } from '../lib/auth-config';

const secret = 'test-secret-for-authentication-that-is-at-least-32-characters';
const env = { SESSION_SECRET: secret, BETTER_AUTH_URL: 'http://localhost:3000', NODE_ENV: 'test' } as NodeJS.ProcessEnv;

test('auth refuses short secrets, non-origin URLs and insecure production URLs', () => {
  for (const overrides of [{ SESSION_SECRET: 'short' }, { BETTER_AUTH_URL: 'https://app.example/path' },
    { NODE_ENV: 'production', BETTER_AUTH_URL: 'http://app.example' }, { BETTER_AUTH_URL: 'ftp://app.example' }] as Partial<NodeJS.ProcessEnv>[]) {
    assert.throws(() => authOptions({ ...env, ...overrides }));
  }
  assert.doesNotThrow(() => authOptions({ ...env, NODE_ENV: 'production', BETTER_AUTH_URL: 'https://app.example' }));
  assert.doesNotThrow(() => authOptions({ ...env, NODE_ENV: 'production' })); // Local Docker uses HTTP on loopback.
});

test('valid, tampered, expired and revoked sessions are checked against storage', async () => {
  const db: Record<string, any[]> = { manual_auth_users: [], manual_auth_sessions: [],
    manual_auth_accounts: [], manual_auth_verifications: [], manual_auth_rate_limits: [] };
  const auth = betterAuth({ ...authOptions(env), database: memoryAdapter(db) });
  const context = await auth.$context;
  const user = await context.internalAdapter.createUser({ name: 'Driver', email: 'driver@example.invalid', emailVerified: true }, { method: 'oauth', oauth: { providerId: 'google' } });
  assert.match(user.id, /^[0-9a-f-]{36}$/);
  const session = await context.internalAdapter.createSession(user.id);
  const cookie = `manual-auth.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, secret)}`)}`;
  const headers = new Headers({ cookie });
  assert.equal((await auth.api.getSession({ headers }))?.user.id, user.id);
  assert.equal(await auth.api.getSession({ headers: new Headers({ cookie: cookie + 'tampered' }) }), null);
  await context.internalAdapter.deleteSession(session.token);
  assert.equal(await auth.api.getSession({ headers }), null);
  const expired = await context.internalAdapter.createSession(user.id);
  await context.internalAdapter.updateSession(expired.token, { expiresAt: new Date(0) });
  const expiredCookie = `manual-auth.session_token=${encodeURIComponent(`${expired.token}.${await makeSignature(expired.token, secret)}`)}`;
  assert.equal(await auth.api.getSession({ headers: new Headers({ cookie: expiredCookie }) }), null);
});

test('Google start creates OAuth state; untrusted origins and invalid callbacks are rejected', async () => {
  const db: Record<string, any[]> = { manual_auth_users: [], manual_auth_sessions: [],
    manual_auth_accounts: [], manual_auth_verifications: [], manual_auth_rate_limits: [] };
  const auth = betterAuth({ ...authOptions({ ...env, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' }),
    database: memoryAdapter(db) });
  const start = (origin: string) => new Request('http://localhost:3000/api/auth/sign-in/social', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin, cookie: 'browser=present' },
    body: JSON.stringify({ provider: 'google', callbackURL: '/', disableRedirect: true }),
  });
  assert.equal((await auth.handler(start('https://untrusted.example'))).status, 403);
  const response = await auth.handler(start('http://localhost:3000'));
  assert.equal(response.status, 200);
  const data = await response.json();
  const google = new URL(data.url);
  assert.equal(google.hostname, 'accounts.google.com');
  assert.equal(google.searchParams.get('redirect_uri'), 'http://localhost:3000/api/auth/callback/google');
  assert.ok(google.searchParams.get('state'));
  const callback = await auth.handler(new Request(`http://localhost:3000/api/auth/callback/google?code=fake&state=${randomUUID()}`));
  assert.equal(callback.status, 302);
  assert.equal(db.manual_auth_sessions.length, 0);
});
