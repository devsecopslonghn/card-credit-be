import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

test('only the greeting and SQLite readiness are served', async t => {
  const app = createApp(':memory:');
  t.after(() => app.close());
  assert.deepEqual((await app.inject('/api/health')).json(), { ok: true });
  assert.deepEqual((await app.inject('/api/hello')).json(), { message: 'Hello World' });
  assert.equal((await app.inject('/api/cards')).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/api/hello' })).statusCode, 404);
});
