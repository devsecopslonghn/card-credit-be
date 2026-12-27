import { entryKinds, type Ledger, type Card, type Entry } from '../shared/domain.js';

const maxMoney = 1_000_000_000_000;
const money = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && Math.abs(x) <= maxMoney;
const positive = (x: unknown) => money(x) && x > 0;
const nonnegative = (x: unknown) => money(x) && x >= 0;
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x);
const text = (x: unknown, max: number) => typeof x === 'string' && x.length <= max;
const date = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const cardKinds = new Set(['personal', 'for_other', 'opening_receivable', 'cashback_card', 'cashback_cash', 'card_payment', 'card_fee', 'card_adjustment']);
export function validateLedger(raw: unknown): Ledger {
  if (!record(raw) || !date(raw.openingDate) || !(raw.openingCash === null || money(raw.openingCash)) ||
      !(raw.monthlyPersonalBudget === null || nonnegative(raw.monthlyPersonalBudget)) || !Array.isArray(raw.cards) || raw.cards.length > 100 || !Array.isArray(raw.entries) || raw.entries.length > 20000) throw new Error('Invalid ledger');
  const cards: Card[] = [];
  const cardIds = new Set<string>();
  for (const c of raw.cards) {
    if (!record(c) || !id(c.id) || cardIds.has(c.id) || !text(c.name, 100) || !String(c.name).trim() ||
      !(c.openingDebt === null || money(c.openingDebt)) || !['outstanding','used-limit','unknown'].includes(String(c.debtBasis)) ||
      ((c.openingDebt === null) !== (c.debtBasis === 'unknown')) ||
      !(c.statementDay === null || (typeof c.statementDay === 'number' && Number.isInteger(c.statementDay) && c.statementDay >= 1 && c.statementDay <= 31)) ||
      !(c.dueDate === null || date(c.dueDate)) || !(c.dueAmount === null || nonnegative(c.dueAmount)) ||
      !(c.dueAsOf === null || date(c.dueAsOf)) ||
      (c.dueAmount !== null && (!c.dueDate || !c.dueAsOf))) throw new Error('Invalid card');
    cardIds.add(c.id);
    cards.push({ id: c.id, name: c.name as string, openingDebt: c.openingDebt as number | null, debtBasis: c.debtBasis as Card['debtBasis'], statementDay: c.statementDay as number | null, dueDate: c.dueDate as string | null, dueAmount: c.dueAmount as number | null, dueAsOf: c.dueAsOf as string | null });
  }
  const entries: Entry[] = [];
  const entryIds = new Set<string>();
  for (const e of raw.entries) {
    if (!record(e) || !id(e.id) || entryIds.has(e.id) || !date(e.date) || e.date < raw.openingDate ||
      !entryKinds.includes(e.kind as Entry['kind']) || !(e.kind === 'cash_adjustment' || e.kind === 'card_adjustment' ? money(e.amount) && e.amount !== 0 : positive(e.amount)) ||
      !(e.cardId === null || (typeof e.cardId === 'string' && cardIds.has(e.cardId))) ||
      (cardKinds.has(String(e.kind)) !== (e.cardId !== null)) ||
      !nonnegative(e.commission) || (e.commission as number) > (e.amount as number) && ['for_other','opening_receivable'].includes(String(e.kind)) ||
      (!['for_other','opening_receivable'].includes(String(e.kind)) && e.commission !== 0) ||
      !(e.referenceId === null || id(e.referenceId)) || (e.kind === 'reimbursement' ? e.referenceId === null : e.referenceId !== null) ||
      !text(e.note, 500)) throw new Error('Invalid transaction');
    entryIds.add(e.id);
    entries.push({ id: e.id, date: e.date, kind: e.kind as Entry['kind'], amount: e.amount as number, cardId: e.cardId as string|null, commission: e.commission as number, referenceId: e.referenceId as string|null, note: e.note as string });
  }
  const receivables = new Map(entries.filter(e => e.kind === 'for_other' || e.kind === 'opening_receivable').map(e => [e.id, { entry: e, paid: 0 }]));
  for (const e of entries.filter(e => e.kind === 'reimbursement')) {
    const r = receivables.get(e.referenceId!);
    if (!r || e.date < r.entry.date) throw new Error('Reimbursement requires an existing purchase');
    r.paid += e.amount;
    if (r.paid > r.entry.amount - r.entry.commission) throw new Error('Reimbursement exceeds the remaining receivable');
  }
  return { openingDate: raw.openingDate, openingCash: raw.openingCash as number|null, monthlyPersonalBudget: raw.monthlyPersonalBudget as number|null, cards, entries };
}
