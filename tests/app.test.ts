import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { summarize, type Ledger, type Entry } from '../shared/domain.js';

const accessKey = 'synthetic-test-key-not-a-production-secret';
const auth = { authorization: 'Bearer ' + accessKey };
const card = { id: 'card1', name: 'Sample card', openingDebt: 5_000, debtBasis: 'outstanding' as const, statementDay: 15, dueDate: '2026-12-31', dueAmount: 0, dueAsOf: '2026-12-20' };
const entry = (id: string, kind: Entry['kind'], amount: number, extra: Partial<Entry> = {}): Entry => ({ id, kind, amount, date: '2026-12-20', cardId: null, commission: 0, referenceId: null, note: '', ...extra });
const opening: Ledger = { openingDate: '2026-12-20', openingCash: 30_000, monthlyPersonalBudget: 5_000, cards: [card], entries: [] };

test('fails closed until owner access is configured', async t => {
  const app = createApp(':memory:');
  t.after(() => app.close());
  assert.equal((await app.inject('/api/health')).statusCode, 200);
  assert.equal((await app.inject('/api/ledger')).statusCode, 503);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', payload: { revision: 0, ledger: opening } })).statusCode, 503);
});
test('only authenticated access, session cookie, optimistic locking and persistence', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-test-'));
  const path = join(dir, 'ledger.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = createApp(path, { accessKey });
  assert.equal((await app.inject('/api/ledger')).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/session', payload: { token: 'wrong' } })).statusCode, 401);
  const login = await app.inject({ method: 'POST', url: '/api/session', payload: { token: accessKey } });
  assert.equal(login.statusCode, 200);
  const cookie = String(login.headers['set-cookie']);
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Secure/);
  assert.equal((await app.inject({ url: '/api/ledger', headers: { cookie: cookie.split(';')[0] } })).statusCode, 200);
  const saved = await app.inject({ method: 'PUT', url: '/api/ledger', headers: auth, payload: { revision: 0, ledger: opening } });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().revision, 1);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', headers: auth, payload: { revision: 0, ledger: opening } })).statusCode, 409);
  await app.close();
  const reopened = createApp(path, { accessKey });
  t.after(() => reopened.close());
  assert.deepEqual((await reopened.inject({ url: '/api/ledger', headers: auth })).json().ledger, opening);
});
test('rejects excessive reimbursements and dangling or duplicate entries', async t => {
  const app = createApp(':memory:', { accessKey });
  t.after(() => app.close());
  const purchase = entry('p', 'for_other', 10_000, { cardId: 'card1', commission: 1_000 });
  for (const entries of [
    [purchase, entry('r', 'reimbursement', 9_001, { referenceId: 'p' })],
    [entry('r', 'reimbursement', 1, { referenceId: 'no' })],
    [purchase, purchase],
    [entry('p', 'personal', 100, { cardId: 'missing' })],
    [entry('p', 'personal', 1.5, { cardId: 'card1' })]
  ]) {
    assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', headers: auth, payload: { revision: 0, ledger: { ...opening, entries } } })).statusCode, 400);
  }
});
test('separates purchases, pending cash, cashback, and payment (no double-counting)', () => {
  const purchase = entry('p', 'for_other', 10_000, { cardId: 'card1', commission: 1_000 });
  const historical = entry('old', 'opening_receivable', 2_000, { cardId: 'card1', commission: 100 });
  const start = summarize({ ...opening, entries: [purchase, historical] }, '2026-12');
  assert.equal(start.knownDebt, 15_000);
  assert.equal(start.cash, 30_000);
  assert.equal(start.freeCash, 15_000);
  assert.equal(start.outstandingReceivables, 10_900);
  assert.equal(start.afterReceivables, 25_900);
  assert.equal(start.monthly.personalSpend, 0);
  assert.equal(start.monthly.commission, 1_000);
  const progress = summarize({ ...opening, entries: [purchase, historical,
    entry('r','reimbursement',9_000,{referenceId:'p'}),entry('cb','cashback_card',2_000,{cardId:'card1'}),
    entry('pay','card_payment',8_000,{cardId:'card1'}), entry('own','personal',600,{cardId:'card1'}),
    entry('fee','card_fee',100,{cardId:'card1'})
  ] }, '2026-12');
  assert.equal(progress.knownDebt, 5_700);
  assert.equal(progress.cash, 31_000);
  assert.equal(progress.freeCash, 25_300);
  assert.equal(progress.outstandingReceivables, 1_900);
  assert.equal(progress.monthly.personalSpend, 600);
  assert.equal(progress.monthly.netCashback, 900);
  assert.equal(progress.cards[0].monthly.netCashback, 900);
});
test('flags unconfirmed opening debt and distinguishes used-limit estimate', () => {
  const unknown = { ...card, openingDebt: null, debtBasis: 'unknown' as const, id: 'unknown' };
  const estimated = { ...card, openingDebt: 4_000, debtBasis: 'used-limit' as const };
  const incomplete = summarize({ ...opening, cards: [unknown, estimated] }, '2026-12');
  assert.equal(incomplete.freeCash, null);
  assert.equal(incomplete.missingDebt, 1);
  assert.equal(incomplete.estimatedDebt, 4_000);
});
