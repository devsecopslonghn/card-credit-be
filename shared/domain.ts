export interface Greeting { message: string }

export type DebtBasis = 'outstanding' | 'used-limit' | 'unknown';
// Public product references attached to the ledger card's stable ID.
// An absent profile is the original v1 representation, including backup checksums.
export interface CardProfile {
  issuer: string | null;
  product: string | null;
  artUrl: string | null;
  terms: string | null;
  sourceUrl: string | null;
  verifiedOn: string | null;
  notes: string | null;
}
export interface Card {
  id: string;
  name: string;
  openingDebt: number | null;
  debtBasis: DebtBasis;
  statementDay: number | null;
  dueDate: string | null;
  dueAmount: number | null;
  dueAsOf: string | null;
  profile?: CardProfile;
}

export const entryKinds = ['personal', 'for_other', 'opening_receivable', 'reimbursement', 'cashback_card', 'cashback_cash', 'card_payment', 'card_fee', 'cash_income', 'cash_expense', 'cash_adjustment', 'card_adjustment', 'refund'] as const;
export type EntryKind = typeof entryKinds[number];
export interface Entry {
  id: string;
  date: string;
  kind: EntryKind;
  amount: number;
  cardId: string | null;
  commission: number;
  referenceId: string | null;
  note: string;
}

export interface Ledger {
  openingDate: string;
  openingCash: number | null;
  monthlyPersonalBudget: number | null;
  cards: Card[];
  entries: Entry[];
}
export interface LedgerRecord { revision: number; ledger: Ledger }
export interface Receivable { entry: Entry; expected: number; received: number; remaining: number }
export interface Refundable { entry: Entry; remaining: number; commission: number }
export interface CardSummary { card: Card; outstanding: number | null; monthly: MonthlySummary }
export interface MonthlySummary {
  personalSpend: number;
  thirdPartySpend: number;
  reimbursements: number;
  cashback: number;
  commission: number;
  cardFees: number;
  netCashback: number;
}
export interface Summary {
  cash: number | null;
  cards: CardSummary[];
  knownDebt: number;
  missingDebt: number;
  estimatedDebt: number;
  receivables: Receivable[];
  refundable: Refundable[];
  outstandingReceivables: number;
  freeCash: number | null;
  afterReceivables: number | null;
  monthly: MonthlySummary;
}
export function todayVN(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)?.value).join('-');
}
export function emptyLedger(): Ledger { return { openingDate: todayVN(), openingCash: null, monthlyPersonalBudget: null, cards: [], entries: [] }; }

const emptyMonthly = (): MonthlySummary => ({ personalSpend: 0, thirdPartySpend: 0, reimbursements: 0, cashback: 0, commission: 0, cardFees: 0, netCashback: 0 });
export function summarize(ledger: Ledger, month: string): Summary {
  let cash = ledger.openingCash;
  const debts = new Map(ledger.cards.map(c => [c.id, c.openingDebt]));
  const received = new Map<string, number>();
  const monthly = emptyMonthly();
  const monthlyByCard = new Map(ledger.cards.map(c => [c.id, emptyMonthly()]));
  const purchases = new Map<string, Refundable>();
  for (const entry of ledger.entries) {
    if (entry.kind === 'personal' || entry.kind === 'cash_expense' || entry.kind === 'for_other') {
      purchases.set(entry.id, { entry, remaining: entry.amount, commission: entry.commission });
    }
  }
  const entryById = new Map(ledger.entries.map(e => [e.id, e]));
  for (const e of ledger.entries) {
    let cashDelta = 0, debtDelta = 0;
    const cardId = e.cardId ?? (e.referenceId ? entryById.get(e.referenceId)?.cardId : null);
    const byCard = cardId ? monthlyByCard.get(cardId) : undefined;
    function post(field: keyof MonthlySummary, value: number) {
      if (e.date.slice(0, 7) !== month) return;
      monthly[field] += value;
      if (byCard) byCard[field] += value;
    }
    switch (e.kind) {
      case 'personal': debtDelta = e.amount; post('personalSpend', e.amount); break;
      case 'for_other':
        debtDelta = e.amount;
        post('thirdPartySpend', e.amount);
        post('commission', e.commission);
        break;
      case 'opening_receivable': break;
      case 'reimbursement':
        cashDelta = e.amount;
        if (e.referenceId) received.set(e.referenceId, (received.get(e.referenceId) ?? 0) + e.amount);
        post('reimbursements', e.amount);
        break;
      case 'cashback_card': debtDelta = -e.amount; post('cashback', e.amount); break;
      case 'cashback_cash': cashDelta = e.amount; post('cashback', e.amount); break;
      case 'card_payment': debtDelta = -e.amount; cashDelta = -e.amount; break;
      case 'card_fee': debtDelta = e.amount; post('cardFees', e.amount); break;
      case 'cash_income': cashDelta = e.amount; break;
      case 'cash_expense': cashDelta = -e.amount; post('personalSpend', e.amount); break;
      case 'cash_adjustment': cashDelta = e.amount; break;
      case 'card_adjustment': debtDelta = e.amount; break;
      case 'refund': {
        // A merchant refund follows the original payment method. It is never a reward.
        const purchase = purchases.get(e.referenceId!)!;
        purchase.remaining -= e.amount;
        purchase.commission -= e.commission;
        if (purchase.entry.kind === 'cash_expense') cashDelta = e.amount;
        else debtDelta = -e.amount;
        if (purchase.entry.kind === 'for_other') {
          post('thirdPartySpend', -e.amount);
          post('commission', -e.commission);
        } else post('personalSpend', -e.amount);
        break;
      }
    }
    if (cash !== null) cash += cashDelta;
    if (cardId) {
      const current = debts.get(cardId);
      if (typeof current === 'number') debts.set(cardId, current + debtDelta);
    }
  }
  const cards = ledger.cards.map(card => {
    const m = monthlyByCard.get(card.id)!;
    m.netCashback = m.cashback - m.commission - m.cardFees;
    return { card, outstanding: debts.get(card.id) ?? null, monthly: m };
  });
  // Credit on one card is not cash that can be used to settle another.
  const knownDebt = cards.reduce((sum, c) => sum + Math.max(0, c.outstanding ?? 0), 0);
  const estimatedDebt = cards.filter(c => c.card.debtBasis === 'used-limit').reduce((sum, c) => sum + Math.max(0, c.outstanding ?? 0), 0);
  const missingDebt = cards.filter(c => c.outstanding === null).length;
  const receivables = ledger.entries.filter(e => e.kind === 'for_other' || e.kind === 'opening_receivable').map(entry => {
    const purchase = purchases.get(entry.id);
    const expected = purchase ? purchase.remaining - purchase.commission : entry.amount - entry.commission;
    const paid = received.get(entry.id) ?? 0;
    return { entry, expected, received: paid, remaining: expected - paid };
  });
  const refundable = [...purchases.values()].map(p => ({
    ...p, remaining: p.remaining - (received.get(p.entry.id) ?? 0)
  })).filter(p => p.remaining > 0);
  const outstandingReceivables = receivables.reduce((sum, r) => sum + r.remaining, 0);
  const freeCash = cash === null || missingDebt > 0 || cards.length === 0 ? null : cash - knownDebt;
  monthly.netCashback = monthly.cashback - monthly.commission - monthly.cardFees;
  return { cash, cards, knownDebt, missingDebt, estimatedDebt, receivables, refundable, outstandingReceivables, freeCash, afterReceivables: freeCash === null ? null : freeCash + outstandingReceivables, monthly };
}
