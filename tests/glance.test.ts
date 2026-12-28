import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomBytes } from 'node:crypto';
import { createApp } from '../server/app.js';
import { todayVN, type Ledger } from '../shared/domain.js';

const ownerKey = 'synthetic-test-key-not-a-production-secret';
const auth = { authorization: 'Bearer ' + ownerKey };
const today = todayVN();
const fixture: Ledger = {
  openingDate: today, openingCash: 30000, monthlyPersonalBudget: 5000,
  cards: [{ id: 'fixture', name: 'Sample card', openingDebt: 5000, debtBasis: 'used-limit',
    statementDay: 15, dueDate: today, dueAsOf: today, dueAmount: 0 }],
  entries: [{ id: 'purchase', date: today, kind: 'for_other', amount: 1000,
    cardId: 'fixture', referenceId: null, commission: 100, note: 'A private fixture note' }]
};

test('glance capability is read-only, scoped, minimized, rotated and revoked across restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'glance-fixture-'));
  const path = join(dir, 'ledger.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let app = createApp(path, { accessKey: ownerKey });
  t.after(() => app.close());
  assert.equal((await app.inject('/api/glance')).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/glance', headers: auth })).statusCode, 401);
  assert.equal((await app.inject('/api/glance-access')).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/glance-access', payload: {} })).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', headers: auth, payload: { revision: 0, ledger: fixture } })).statusCode, 200);
  const newLink = async () => {
    const response = await app.inject({ method: 'POST', url: '/api/glance-access', headers: auth, payload: {} });
    assert.equal(response.statusCode, 200); assert.equal(response.headers['cache-control'], 'no-store');
    return response.json().token as string;
  };
  const token = await newLink();
  const headers = { authorization: 'Bearer ' + token };
  const read = await app.inject({ url: '/api/glance', headers });
  assert.equal(read.statusCode, 200);
  assert.equal(read.headers['cache-control'], 'no-store');
  assert.equal(read.headers['x-robots-tag'], 'noindex, nofollow, noarchive');
  const result = read.json();
  assert.equal(result.freeCash, 24000);
  assert.equal(result.estimatedDebt, 6000);
  assert.equal(result.outstandingReceivables, 900);
  assert.equal(result.afterReceivables, 24900);
  assert.equal(result.cards[0].dueAmount, 0);
  assert.deepEqual(Object.keys(result.cards[0]).sort(), ['name','outstanding','debtBasis','dueDate','dueAmount','dueAsOf','schedule','rewardProgress'].sort());
  assert.ok(!read.body.includes('private fixture note'));
  assert.equal((await app.inject({ url: '/api/glance?key=anything', headers })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/ledger', headers })).statusCode, 401);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', headers, payload: { revision: 1, ledger: fixture } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/glance-access', headers, payload: {} })).statusCode, 401);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/glance-access', headers })).statusCode, 401);
  await app.close();
  app = createApp(path, { accessKey: ownerKey });
  assert.equal((await app.inject({ url: '/api/glance', headers })).statusCode, 200);
  const rotated = await newLink();
  assert.notEqual(token, rotated);
  assert.equal((await app.inject({ url: '/api/glance', headers })).statusCode, 401);
  const current = { authorization: 'Bearer ' + rotated };
  assert.equal((await app.inject({ url: '/api/glance', headers: current })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/glance-access', headers: auth })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/glance', headers: current })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/ledger', headers: auth })).json().revision, 1);
  const last = await newLink();
  await app.close();
  app = createApp(path, { accessKey: ownerKey + '-rotated' });
  assert.equal((await app.inject({ url: '/api/glance', headers: { authorization: 'Bearer ' + last } })).statusCode, 401);
});

test('glance reader has a bounded independent rate limit', async t => {
  const app = createApp(':memory:', { accessKey: ownerKey });
  t.after(() => app.close());
  for (let i=0; i<120; i++) assert.equal((await app.inject('/api/glance')).statusCode, 401);
  assert.equal((await app.inject('/api/glance')).statusCode, 429);
  assert.equal((await app.inject('/api/health')).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/ledger', headers: auth })).statusCode, 200);
});


test('adopts an existing pre-generation dashboard link without rotating it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'glance-upgrade-'));
  const path = join(dir, 'ledger.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path);
  const token = 'ccg_' + randomBytes(32).toString('base64url');
  const digest = createHmac('sha256', ownerKey).update('card-credit-glance-v1\0' + token).digest('hex');
  db.exec('CREATE TABLE glance_access (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, created_at TEXT NOT NULL)');
  db.prepare('INSERT INTO glance_access VALUES (1, ?, ?)').run(digest, new Date().toISOString());
  db.close();
  const app = createApp(path, { accessKey: ownerKey });
  t.after(() => app.close());
  const status = (await app.inject({ url: '/api/glance-access', headers: auth })).json();
  assert.equal(status.active, true);
  assert.equal(status.generation, 1);
  assert.equal((await app.inject({ url: '/api/glance', headers: { authorization: 'Bearer ' + token } })).statusCode, 200);
});
