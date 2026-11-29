import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { session } from '../lib/session';

const secret = 'a'.repeat(64);
test('different browsers get different identities', () => {
  assert.notEqual(session(undefined, secret).id, session(undefined, secret).id);
});
test('a valid cookie preserves its identity', () => {
  const first = session(undefined, secret);
  assert.equal(session(first.cookie, secret).id, first.id);
});
test('tampered signatures and rotated secrets cannot impersonate a session', () => {
  const first = session(undefined, secret);
  assert.notEqual(session(first.cookie.slice(0, -4) + 'fake', secret).id, first.id);
  assert.notEqual(session(first.cookie, 'b'.repeat(64)).id, first.id);
});
test('short signing secrets are refused', () => {
  assert.throws(() => session(undefined, 'short'));
});
