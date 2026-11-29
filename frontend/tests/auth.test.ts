import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { makeSignature, verifyPassword } from 'better-auth/crypto';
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
    manual_auth_credentials: [], manual_auth_verifications: [], manual_auth_rate_limits: [] };
  const auth = betterAuth({ ...authOptions(env), database: memoryAdapter(db) });
  const context = await auth.$context;
  const user = await context.internalAdapter.createUser({ name: 'Driver', email: 'driver@example.invalid', emailVerified: true }, { method: 'email-password' });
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

function testAuth(overrides: Partial<NodeJS.ProcessEnv> = {}) {
  const db: Record<string, any[]> = { manual_auth_users: [], manual_auth_sessions: [],
    manual_auth_credentials: [], manual_auth_verifications: [], manual_auth_rate_limits: [] };
  const auth = betterAuth({ ...authOptions({ ...env, ...overrides }), database: memoryAdapter(db) });
  const post = (path: string, body: object, origin = 'http://localhost:3000') => auth.handler(new Request(`http://localhost:3000/api/auth/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin, cookie: 'browser=present' },
    body: JSON.stringify(body),
  }));
  return { db, post };
}

const credentials = { name: 'Driver', email: 'driver@example.com', password: 'A long test passphrase 123!' };

test('registration hashes passwords, creates a session and rejects duplicate accounts without replacing credentials', async () => {
  const { db, post } = testAuth();
  const response = await post('sign-up/email', credentials);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(response.headers.get('set-cookie')?.includes('manual-auth.session_token='));
  assert.equal(data.user.emailVerified, false);
  assert.equal(db.manual_auth_credentials.length, 1);
  const stored = db.manual_auth_credentials[0];
  assert.equal(stored.providerId, 'credential');
  assert.notEqual(stored.password, credentials.password);
  assert.equal(await verifyPassword({ password: credentials.password, hash: stored.password }), true);
  assert.equal(JSON.stringify(data).includes(stored.password), false);
  const second = await post('sign-up/email', { ...credentials, email: 'other@example.com' });
  assert.equal(second.status, 200);
  assert.notEqual(db.manual_auth_credentials[1].password, stored.password); // Independent salts.
  const duplicate = await post('sign-up/email', { ...credentials, email: 'DRIVER@example.com', password: 'A different password 123!' });
  assert.equal(duplicate.status, 422);
  assert.equal(db.manual_auth_users.length, 2);
  assert.equal(db.manual_auth_credentials[0].password, stored.password);
});

test('password login accepts valid credentials and rejects incorrect or unknown credentials identically', async () => {
  const { db, post } = testAuth();
  await post('sign-up/email', credentials);
  const valid = await post('sign-in/email', { email: 'DRIVER@example.com', password: credentials.password });
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).user.id, db.manual_auth_users[0].id);
  const before = db.manual_auth_sessions.length;
  const bad = await post('sign-in/email', { ...credentials, password: 'Not the right password' });
  const missing = await post('sign-in/email', { ...credentials, email: 'unknown@example.com' });
  assert.equal(bad.status, 401);
  assert.equal(missing.status, 401);
  assert.deepEqual(await bad.json(), await missing.json());
  assert.equal(db.manual_auth_sessions.length, before);
});

test('registration validates email and password bounds, blocks foreign origins and disables Google', async () => {
  const { db, post } = testAuth();
  for (const values of [{ password: 'short' }, { password: 'x'.repeat(129) }, { email: 'invalid-email' }]) {
    const response = await post('sign-up/email', { ...credentials, ...values });
    assert.ok(response.status >= 400 && response.status < 500);
  }
  assert.equal((await post('sign-up/email', credentials, 'https://untrusted.example')).status, 403);
  assert.equal((await post('sign-in/email', credentials, 'https://untrusted.example')).status, 403);
  assert.equal((await post('sign-in/social', { provider: 'google', callbackURL: '/' })).status, 404);
  assert.equal(db.manual_auth_users.length, 0);
});

test('repeated password attempts are rate limited', async () => {
  const { post } = testAuth();
  for (let i = 0; i < 10; i++) await post('sign-in/email', credentials);
  assert.equal((await post('sign-in/email', credentials)).status, 429);
});


test('development accepts loopback origins on any port; production and lookalike domains stay restricted', async () => {
  const localOrigins = ['http://localhost:55522', 'http://localhost', 'http://127.0.0.1:4173', 'http://[::1]:9876', 'https://localhost:4443'];
  for (const origin of localOrigins) {
    const { post } = testAuth({ NODE_ENV: 'development' });
    assert.equal((await post('sign-up/email', credentials, origin)).status, 200, origin);
    assert.equal((await post('sign-in/email', credentials, origin)).status, 200, origin);
  }
  const rejected = ['http://localhost.evil.test:55522', 'http://127.0.0.1.evil.test', 'http://192.168.1.20:3000', 'null'];
  for (const origin of rejected) {
    const { post } = testAuth({ NODE_ENV: 'development' });
    assert.equal((await post('sign-up/email', credentials, origin)).status, 403, origin);
  }
  const { post } = testAuth({ NODE_ENV: 'production', BETTER_AUTH_URL: 'https://manual.example' });
  for (const origin of localOrigins) assert.equal((await post('sign-in/email', credentials, origin)).status, 403, origin);
});
