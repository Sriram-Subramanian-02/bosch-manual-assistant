import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameOrigin, isLoopbackOrigin } from '../lib/origin';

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


test('development proxy accepts loopback port changes but keeps public hosts and production isolated', () => {
  for (const origin of ['http://localhost:55522', 'http://127.0.0.1:4173', 'http://[::1]:9000', 'https://localhost:4443']) {
    assert.equal(isLoopbackOrigin(origin), true);
    assert.equal(sameOrigin(origin, 'localhost:3000', true), true);
    assert.equal(sameOrigin(origin, 'localhost:3000', false), false);
    assert.equal(sameOrigin(origin, 'manual.example', true), false);
  }
  for (const origin of ['http://localhost.evil.test', 'http://localhost:55522/path', 'http://localhost:55522?x=1', 'http://user@localhost:55522', 'http://192.168.1.2', 'null', null]) {
    assert.equal(isLoopbackOrigin(origin), false);
    assert.equal(sameOrigin(origin, 'localhost:3000', true), false);
  }
});
