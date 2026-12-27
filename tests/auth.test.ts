import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';

const accessKey = 'synthetic-owner-access-for-isolated-tests-only';
const browser = { host: 'ledger.example', origin: 'https://ledger.example', 'sec-fetch-site': 'same-origin' };
const session = '/api/session';
const ledger = '/api/ledger';
type App = ReturnType<typeof createApp>;

async function signIn(app: App, headers: Record<string, string> = browser) {
  const login = await app.inject({ method: 'POST', url: session, headers, payload: { token: accessKey } });
  assert.equal(login.statusCode, 200);
  assert.equal(login.headers['cache-control'], 'no-store');
  assert.deepEqual(login.json(), { ok: true });
  return String(login.headers['set-cookie']).split(';')[0];
}

test('rejects foreign origins, including sibling domains, before mutating the ledger or signing out', async t => {
  const app = createApp(':memory:', { accessKey });
  t.after(() => app.close());
  const cookie = await signIn(app);
  const payload = (await app.inject({ url: ledger, headers: { cookie } })).json();
  payload.ledger.openingCash = 500;
  for (const origin of ['null', 'https://other.example', 'http://ledger.example', 'https://ledger.example:8080']) {
    const headers = { host: browser.host, cookie, origin, 'x-forwarded-host': 'other.example' };
    assert.equal((await app.inject({ method: 'POST', url: session, headers, payload: { token: accessKey } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'PUT', url: ledger, headers, payload })).statusCode, 403);
    assert.equal((await app.inject({ method: 'DELETE', url: session, headers })).statusCode, 403);
  }
  for (const headers of [{ cookie }, { ...browser, cookie, 'sec-fetch-site': 'same-site' }]) {
    assert.equal((await app.inject({ method: 'PUT', url: ledger, headers, payload })).statusCode, 403);
    assert.equal((await app.inject({ method: 'DELETE', url: session, headers })).statusCode, 403);
  }
  const headers = { ...browser, cookie };
  assert.equal((await app.inject({ method: 'PUT', url: ledger, headers, payload })).statusCode, 200);
  const logout = await app.inject({ method: 'DELETE', url: session, headers });
  assert.equal(logout.statusCode, 200);
  assert.match(String(logout.headers['set-cookie']), /Max-Age=0/);
  assert.equal((await app.inject({ url: ledger, headers: { cookie } })).statusCode, 401);
});

test('opaque sessions survive a restart but expire, rotate and are invalidated by a key change', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const dir = mkdtempSync(join(tmpdir(), 'cc-auth-'));
  const path = join(dir, 'synthetic.sqlite');
  let app = createApp(path, { accessKey });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const status = async (cookie: string) => (await app.inject({ url: ledger, headers: { cookie } })).statusCode;
  const first = await signIn(app);
  const second = await signIn(app, { ...browser, cookie: first });
  assert.notEqual(first, second);
  assert.equal(await status(first), 401);
  assert.equal(await status(second + 'x'), 401);
  await app.close();
  app = createApp(path, { accessKey });
  assert.equal(await status(second), 200);
  t.mock.timers.tick(7 * 24 * 60 * 60 * 1000);
  assert.equal(await status(second), 401);
  const fresh = await signIn(app);
  await app.close();
  app = createApp(path, { accessKey: accessKey + '-rotated' });
  assert.equal(await status(fresh), 401);
});

test('login and Bearer failures share a rolling limit while existing sessions remain usable', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const app = createApp(':memory:', { accessKey });
  t.after(() => app.close());
  const badLogin = () => app.inject({ method: 'POST', url: session, payload: { token: 'wrong' } });
  const bearer = (key: string) => app.inject({ url: ledger, headers: { authorization: 'Bearer ' + key } });
  for (let i = 0; i < 5; i++) assert.equal((await badLogin()).statusCode, 401);
  t.mock.timers.tick(15_000);
  const cookie = await signIn(app);
  for (let i = 0; i < 5; i++) assert.equal((await bearer('wrong')).statusCode, 401);
  const blocked = await badLogin();
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers['retry-after'], '45');
  assert.equal((await bearer(accessKey)).statusCode, 429);
  assert.equal((await app.inject({ url: ledger, headers: { cookie } })).statusCode, 200);
  t.mock.timers.tick(45_000);
  assert.equal((await bearer(accessKey)).statusCode, 200);
});

test('login requires a configured key and bounded JSON body', async t => {
  const disabled = createApp(':memory:', { accessKey: ' '.repeat(32) });
  const app = createApp(':memory:', { accessKey });
  t.after(async () => { await app.close(); await disabled.close(); });
  assert.equal((await disabled.inject({ method: 'POST', url: session, payload: { token: accessKey } })).statusCode, 503);
  const plain = await app.inject({ method: 'POST', url: session, headers: { 'content-type': 'text/plain' }, payload: '{}' });
  assert.equal(plain.statusCode, 415);
  const oversized = await app.inject({ method: 'POST', url: session, payload: { token: 'x'.repeat(8192) } });
  assert.equal(oversized.statusCode, 413);
});
