import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { validateLedger } from '../shared/validation.js';
import { summarize, type Ledger, type Entry } from '../shared/domain.js';

const accessKey = 'synthetic-test-key-not-a-production-secret';
const auth = { authorization: 'Bearer ' + accessKey };
const card = { id: 'card1', name: 'Sample card', openingDebt: 5_000, debtBasis: 'outstanding' as const, statementDay: 15, dueDate: '2024-12-31', dueAmount: 0, dueAsOf: '2024-12-20' };
const entry = (id: string, kind: Entry['kind'], amount: number, extra: Partial<Entry> = {}): Entry => ({ id, kind, amount, date: '2024-12-20', cardId: null, commission: 0, referenceId: null, note: '', ...extra });
const opening: Ledger = { openingDate: '2024-12-20', openingCash: 30_000, monthlyPersonalBudget: 5_000, cards: [card], entries: [] };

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
  const start = summarize({ ...opening, entries: [purchase, historical] }, '2024-12');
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
  ] }, '2024-12');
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
  const incomplete = summarize({ ...opening, cards: [unknown, estimated] }, '2024-12');
  assert.equal(incomplete.freeCash, null);
  assert.equal(incomplete.missingDebt, 1);
  assert.equal(incomplete.estimatedDebt, 4_000);
});

test('opening items and refunds never create extra debt, reward, or cash', () => {
  const start = entry('open', 'opening_receivable', 2000, { cardId: card.id });
  const oldPayment = entry('collected', 'reimbursement', 500, { referenceId: start.id });
  const own = entry('own', 'personal', 900, { cardId: card.id });
  const other = entry('other', 'for_other', 10000, { cardId: card.id, commission: 1000 });
  const cash = entry('cash', 'cash_expense', 800);
  const entries = [start, oldPayment, own, other, cash,
    entry('return1', 'refund', 200, { referenceId: own.id }),
    entry('return2', 'refund', 300, { referenceId: cash.id }),
    entry('return3', 'refund', 2000, { referenceId: other.id, commission: 200 }),
    entry('partial', 'reimbursement', 2200, { referenceId: other.id }),
    entry('fee', 'card_fee', 100, { cardId: card.id }),
    entry('posted', 'cashback_cash', 300, { cardId: card.id })
  ];
  const ledger = validateLedger({ ...opening, entries: [...entries].reverse() });
  const s = summarize(ledger, '2024-12');
  assert.equal(s.knownDebt, 13800);
  assert.equal(s.cash, 32500);
  assert.equal(s.freeCash, 18700);
  assert.equal(s.outstandingReceivables, 6500);
  assert.equal(s.refundable.find(p => p.entry.id === other.id)?.remaining, 5800);
  assert.equal(s.afterReceivables, 25200);
  assert.deepEqual(s.monthly, { personalSpend: 1200, thirdPartySpend: 8000, reimbursements: 2700, cashback: 300, commission: 800, cardFees: 100, netCashback: -600 });
  assert.equal(s.cards[0].monthly.netCashback, -600);
  assert.equal(s.cards[0].monthly.personalSpend, 700);
  assert.equal(s.cards[0].monthly.reimbursements, 2700);
  const nextMonth = entry('final', 'reimbursement', 5000, { referenceId: other.id, date: '2025-01-02' });
  const final = summarize(validateLedger({ ...opening, entries: [...entries, nextMonth] }), '2025-01');
  assert.equal(final.outstandingReceivables, 1500);
  assert.equal(final.afterReceivables, s.afterReceivables);
  assert.equal(final.monthly.reimbursements, 5000);
  assert.equal(final.monthly.netCashback, 0);
  assert.equal(final.cards[0].monthly.personalSpend, 0);
});

test('credit never offsets another card, unknown balances stay unknown, and payment leaves statement observations intact', () => {
  const second = { ...card, id: 'card2', openingDebt: 1000, dueAmount: 1000 };
  const ledger = { ...opening, cards: [card, second], entries: [
    entry('reward', 'cashback_card', 7000, { cardId: card.id }),
    entry('pay', 'card_payment', 600, { cardId: second.id }),
    entry('fee', 'card_fee', 100, { cardId: second.id }),
  ] };
  const s = summarize(validateLedger(ledger), '2024-12');
  assert.equal(s.cash, 29400);
  assert.equal(s.knownDebt, 500);
  assert.equal(s.freeCash, 28900);
  assert.equal(s.cards[0].outstanding, -2000);
  assert.equal(s.cards[0].monthly.netCashback, 7000);
  assert.equal(s.cards[1].monthly.netCashback, -100);
  assert.equal(s.cards[1].card.dueAmount, 1000);
  for (const partial of [
    { ...ledger, openingCash: null },
    { ...ledger, cards: [card, { ...second, openingDebt: null, debtBasis: 'unknown' }] },
    { ...opening, cards: [] }
  ]) {
    const result = summarize(validateLedger(partial), '2024-12');
    assert.equal(result.freeCash, null);
    assert.equal(result.afterReceivables, null);
  }
});

test('malformed restores and duplicated snapshot receivables cannot mutate the saved revision', async t => {
  const app = createApp(':memory:', { accessKey });
  t.after(() => app.close());
  const historical = entry('old', 'opening_receivable', 9000, { cardId: card.id, note: 'Ticket A' });
  const other = entry('other', 'for_other', 10000, { cardId: card.id, commission: 1000, note: ' ticket  a ' });
  const refund = entry('refund', 'refund', 8000, { referenceId: other.id });
  const paid = entry('paid', 'reimbursement', 2000, { referenceId: other.id });
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/ledger', headers: auth, payload });
  const good = { ...opening, entries: [historical] };
  assert.equal((await put({ revision: 0, ledger: good })).statusCode, 200);
  for (const ledger of [
    { ...good, extra: true }, { ...good, openingDate: '2099-01-01' },
    { ...good, cards: [{ ...card, debtBasis: ['outstanding'] }] },
    { ...good, cards: [{ ...card, dueAsOf: '2099-01-01' }] },
    { ...good, cards: [{ ...card, dueAsOf: null }] },
    { ...good, entries: [{ ...historical, date: '2024-12-21' }] },
    { ...good, entries: [{ ...other, date: '2099-01-01' }] },
    { ...good, entries: [historical, { ...historical, id: 'duplicate' }] },
    { ...good, entries: [other, historical] },
    { ...good, entries: [other, refund, paid] },
    { ...good, entries: [other, { ...refund, amount: 10000 }] },
    { ...good, entries: [other, { ...refund, commission: 1200 }] },
    { ...good, entries: [other, refund, { ...refund, id: 'again' }] },
    { ...good, entries: [other, { ...refund, extra: 'unsupported' }] },
    { ...good, entries: [refund] },
  ]) assert.equal((await put({ revision: 1, ledger })).statusCode, 400);
  for (const revision of [-1, 0.1, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await put({ revision, ledger: opening })).statusCode, 400);
  }
  assert.equal((await put({ revision: 1, ledger: opening, unsupportedVersion: true })).statusCode, 400);
  assert.deepEqual((await app.inject({ url: '/api/ledger', headers: auth })).json(), { revision: 1, ledger: good });
  const restored = await put({ revision: 1, ledger: { ...good, entries: [other, { ...refund, amount: 10000, commission: 1000 }] } });
  assert.equal(restored.statusCode, 200);
  const s = summarize(restored.json().ledger, '2024-12');
  assert.equal(s.outstandingReceivables, 0);
  assert.equal(s.freeCash, 25000);
  assert.equal(s.monthly.netCashback, 0);
});

test('refuses unsafe aggregate arithmetic even when individual VND amounts are valid', () => {
  const entries = Array.from({ length: 9100 }, (_, i) => entry('inc' + i, 'cash_income', 1_000_000_000_000));
  assert.throws(() => validateLedger({ ...opening, entries }), /safe range/);
});
