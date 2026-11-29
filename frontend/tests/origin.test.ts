import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameOrigin } from '../lib/origin';

test('accepts matching public and local hosts regardless of internal Next URL', () => {
  assert.ok(sameOrigin('http://127.0.0.1:3000', '127.0.0.1:3000'));
  assert.ok(sameOrigin('https://manual.vercel.app', 'manual.vercel.app'));
});
test('rejects cross-origin, missing and malformed origins', () => {
  for (const value of [null, 'null', 'https://evil.test', 'https://manual.vercel.app.evil.test', 'https://manual.vercel.app/path', 'ftp://manual.vercel.app']) {
    assert.equal(sameOrigin(value, 'manual.vercel.app'), false);
  }
  assert.equal(sameOrigin('http://localhost:3001', 'localhost:3000'), false);
});
