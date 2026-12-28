import { entryKinds, todayVN, type Ledger, type LedgerRecord, type Card, type CardProfile, type Entry } from './domain.js';

import { validateRewards } from './rewards.js';
import { validateTracking } from './tracking.js';

const maxMoney = 1_000_000_000_000;
const money = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && Math.abs(x) <= maxMoney;
const positive = (x: unknown) => money(x) && x > 0;
const nonnegative = (x: unknown) => money(x) && x >= 0;
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x);
const text = (x: unknown, max: number) => typeof x === 'string' && x.length <= max;
const date = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const cardKinds = new Set(['personal', 'self_purchase', 'for_other', 'opening_receivable', 'cashback_card', 'cashback_cash', 'cashback_reversal_card', 'cashback_reversal_cash', 'card_payment', 'card_fee', 'card_adjustment']);
// These are links for an explicit user action only. Never dereference them
// on the server or render them as automatic network requests.
export function sensitiveText(value: string) {
  const normalized = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '');
  return /(?:[0-9][\s.-]*){13}|\b(?:cvv2?|cvc2?|otp|pin(?=\s*[:=0-9])|password|passcode|mật khẩu|bearer|access[_ -]?token)\b/iu.test(normalized);
}
function publicLink(value: unknown): string | null {
  if (value === null) return null;
  try {
    if (typeof value === 'string' && value.length <= 512 && /^https:\/\//i.test(value) &&
        !/[?#@\\\s]/.test(value)) {
      const url = new URL(value);
      if (!url.port && !url.username && !url.password &&
          /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/.test(url.hostname) &&
          !/\.(?:local|localhost|internal|home|lan|onion)$/.test(url.hostname) &&
          !sensitiveText(decodeURIComponent(url.pathname))) return value;
    }
  } catch { /* Malformed links must not reach a browser. */ }
  throw new Error('Unsafe public link');
}

export function validateProfile(raw: unknown): CardProfile {
  if (!record(raw) || Object.keys(raw).length !== 7) throw new Error('Invalid card profile');
  function field(value: unknown, max: number) {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid card profile');
    if (sensitiveText(value)) throw new Error('Sensitive card information');
    return value;
  }
  const issuer = field(raw.issuer, 80), product = field(raw.product, 120);
  const terms = field(raw.terms, 500), notes = field(raw.notes, 250);
  const sourceUrl = publicLink(raw.sourceUrl), artUrl = publicLink(raw.artUrl);
  const verifiedOn = raw.verifiedOn;
  if ((verifiedOn !== null && (!date(verifiedOn) || verifiedOn > todayVN())) ||
      ((sourceUrl === null) !== (verifiedOn === null)) || ((terms || artUrl) && !sourceUrl)) {
    throw new Error('Source and verification date required');
  }
  if (!issuer && !product && !sourceUrl && !notes) throw new Error('Invalid card profile');
  return { issuer, product, artUrl, terms, sourceUrl, verifiedOn, notes };
}

// A full replacement must never silently drop fields from another schema.
export function validateRecord(raw: unknown): LedgerRecord {
  if (!record(raw) || Object.keys(raw).length !== 2 || typeof raw.revision !== 'number' ||
      !Number.isSafeInteger(raw.revision) || raw.revision < 0) throw new Error('Invalid revision');
  return { revision: raw.revision, ledger: validateLedger(raw.ledger) };
}

export function validateLedger(raw: unknown): Ledger {
  const today = todayVN();
  if (!record(raw) || Object.keys(raw).length !== (Object.hasOwn(raw,'rewards')?6:5) || !date(raw.openingDate) || raw.openingDate > today || !(raw.openingCash === null || money(raw.openingCash)) ||
      !(raw.monthlyPersonalBudget === null || nonnegative(raw.monthlyPersonalBudget)) || !Array.isArray(raw.cards) || raw.cards.length > 100 || !Array.isArray(raw.entries) || raw.entries.length > 20000) throw new Error('Invalid ledger');
  // Bound absolute flows, including both sides of a payment and any projected receipts.
  let exposure = Math.abs(raw.openingCash ?? 0) + Number(raw.monthlyPersonalBudget);
  const cards: Card[] = [];
  const cardIds = new Set<string>();
  for (const c of raw.cards) {
    if (!record(c) || Object.keys(c).length !== (8 + Number(Object.hasOwn(c, 'profile')) + Number(Object.hasOwn(c, 'tracking'))) || !id(c.id) || cardIds.has(c.id) || !text(c.name, 100) || !String(c.name).trim() ||
      !(c.openingDebt === null || money(c.openingDebt)) || typeof c.debtBasis !== 'string' || !['outstanding','used-limit','unknown'].includes(c.debtBasis) ||
      ((c.openingDebt === null) !== (c.debtBasis === 'unknown')) ||
      !(c.statementDay === null || (typeof c.statementDay === 'number' && Number.isInteger(c.statementDay) && c.statementDay >= 1 && c.statementDay <= 31)) ||
      !(c.dueDate === null || date(c.dueDate)) || !(c.dueAmount === null || nonnegative(c.dueAmount)) ||
      !(c.dueAsOf === null || (date(c.dueAsOf) && c.dueAsOf <= today && c.dueDate !== null)) ||
      (c.dueAmount !== null && (!c.dueDate || !c.dueAsOf))) throw new Error('Invalid card');
    exposure += Math.abs(c.openingDebt ?? 0);
    cardIds.add(c.id);
    cards.push({ id: c.id, name: c.name as string, openingDebt: c.openingDebt as number | null, debtBasis: c.debtBasis as Card['debtBasis'], statementDay: c.statementDay as number | null, dueDate: c.dueDate as string | null, dueAmount: c.dueAmount as number | null, dueAsOf: c.dueAsOf as string | null,
      ...(Object.hasOwn(c, 'profile') ? { profile: validateProfile(c.profile) } : {}),
      ...(Object.hasOwn(c, 'tracking') ? { tracking: validateTracking(c.tracking,today) } : {}) });
  }
  const entries: Entry[] = [];
  const entryIds = new Set<string>();
  for (const e of raw.entries) {
    if (!record(e) || Object.keys(e).length !== 8 || !id(e.id) || entryIds.has(e.id) || !date(e.date) || e.date < raw.openingDate || e.date > today ||
      (e.kind === 'opening_receivable' && e.date !== raw.openingDate) ||
      !entryKinds.includes(e.kind as Entry['kind']) || !(e.kind === 'cash_adjustment' || e.kind === 'card_adjustment' ? money(e.amount) && e.amount !== 0 : positive(e.amount)) ||
      !(e.cardId === null || (typeof e.cardId === 'string' && cardIds.has(e.cardId))) ||
      (cardKinds.has(String(e.kind)) !== (e.cardId !== null)) ||
      !nonnegative(e.commission) || (['for_other','opening_receivable','refund'].includes(String(e.kind))
        ? (e.commission as number) > (e.amount as number) : e.commission !== 0) ||
      !(e.referenceId === null || id(e.referenceId)) ||
      (['reimbursement','refund','self_topup','self_return'].includes(String(e.kind)) !== (e.referenceId !== null)) ||
      !text(e.note, 500)) throw new Error('Invalid transaction');
    exposure += 2 * Math.abs(e.amount as number);
    if (!Number.isSafeInteger(exposure)) throw new Error('Ledger total exceeds safe range');
    entryIds.add(e.id);
    entries.push({ id: e.id, date: e.date, kind: e.kind as Entry['kind'], amount: e.amount as number, cardId: e.cardId as string|null, commission: e.commission as number, referenceId: e.referenceId as string|null, note: e.note as string });
  }
  const opening = new Set<string>();
  const purchases = new Map<string, { entry: Entry; paid: number; amount: number; commission: number }>();
  const identity = (e: Entry) => JSON.stringify([
    e.cardId, e.amount - e.commission, e.note.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
  ]);
  for (const e of entries) {
    if (e.kind === 'opening_receivable') {
      const key = identity(e);
      if (opening.has(key)) throw new Error('Duplicate opening receivable');
      opening.add(key);
    }
    if (['personal', 'self_purchase', 'cash_expense', 'for_other', 'opening_receivable'].includes(e.kind)) {
      purchases.set(e.id, { entry: e, paid: 0, amount: e.amount, commission: e.commission });
    }
  }
  // Resolve links independently of backup order. A refund reverses the original charge
  // and only the commission explicitly cancelled, never an inferred cash receipt.
  for (const e of entries) {
    if (e.kind === 'for_other' && e.date === raw.openingDate && opening.has(identity(e))) {
      throw new Error('Duplicate opening receivable');
    }
    if (e.referenceId === null) continue;
    const p = purchases.get(e.referenceId);
    if (!p || e.date < p.entry.date) throw new Error('Invalid purchase reference');
    if (e.kind === 'refund') {
      if (p.entry.kind === 'opening_receivable') throw new Error('Invalid refund');
      p.amount -= e.amount;
      p.commission -= e.commission;
      if (p.commission < 0 || p.amount < p.commission) throw new Error('Invalid refund');
    } else if(e.kind==='self_topup'||e.kind==='self_return'){
      if(p.entry.kind!=='self_purchase')throw new Error('Invalid self funding reference');
      p.paid += e.kind==='self_topup'?e.amount:-e.amount;
    } else {
      if (p.entry.kind !== 'for_other' && p.entry.kind !== 'opening_receivable') throw new Error('Invalid purchase reference');
      p.paid += e.amount;
    }
    if (p.entry.kind!=='self_purchase'&&p.paid > p.amount - p.commission) throw new Error('Reimbursement exceeds the remaining receivable');
  }
  for(const p of purchases.values())if(p.entry.kind==='self_purchase'&&p.paid<0)throw new Error('Self funding return exceeds funds received');
  return { openingDate: raw.openingDate, openingCash: raw.openingCash as number|null, monthlyPersonalBudget: raw.monthlyPersonalBudget as number|null, cards, entries,
    ...(Object.hasOwn(raw,'rewards')?{rewards:validateRewards(raw.rewards,cardIds,entries,today)}:{}) };
}
