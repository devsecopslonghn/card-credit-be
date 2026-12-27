export interface Greeting { message: string }

export type DebtBasis = 'outstanding' | 'used-limit' | 'unknown';
export interface Card {
  id: string;
  name: string;
  openingDebt: number | null;
  debtBasis: DebtBasis;
  statementDay: number | null;
  dueDate: string | null;
  dueAmount: number | null;
  dueAsOf: string | null;
}

export const entryKinds = ['personal', 'for_other', 'opening_receivable', 'reimbursement', 'cashback_card', 'cashback_cash', 'card_payment', 'card_fee', 'cash_income', 'cash_expense', 'cash_adjustment', 'card_adjustment'] as const;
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
  const entryById = new Map(ledger.entries.map(e => [e.id,e]));
  for (const e of ledger.entries) {
    let cashDelta = 0, debtDelta = 0;
    const inMonth = e.date.slice(0, 7) === month;
    switch (e.kind) {
      case 'personal': debtDelta = e.amount; if (inMonth) monthly.personalSpend += e.amount; break;
      case 'for_other': debtDelta = e.amount; if (inMonth) { monthly.thirdPartySpend += e.amount; monthly.commission += e.commission; } break;
      case 'opening_receivable': break;
      case 'reimbursement':
        cashDelta = e.amount;
        if (e.referenceId) received.set(e.referenceId, (received.get(e.referenceId) ?? 0) + e.amount);
        if (inMonth) monthly.reimbursements += e.amount;
        break;
      case 'cashback_card': debtDelta = -e.amount; if (inMonth) monthly.cashback += e.amount; break;
      case 'cashback_cash': cashDelta = e.amount; if (inMonth) monthly.cashback += e.amount; break;
      case 'card_payment': debtDelta = -e.amount; cashDelta = -e.amount; break;
      case 'card_fee': debtDelta = e.amount; if (inMonth) monthly.cardFees += e.amount; break;
      case 'cash_income': cashDelta = e.amount; break;
      case 'cash_expense': cashDelta = -e.amount; if (inMonth) monthly.personalSpend += e.amount; break;
      case 'cash_adjustment': cashDelta = e.amount; break;
      case 'card_adjustment': debtDelta = e.amount; break;
    }
    if (inMonth) {
      const cardId = e.cardId ?? (e.referenceId ? entryById.get(e.referenceId)?.cardId : null);
      const m = cardId ? monthlyByCard.get(cardId) : undefined;
      if (m) {
        if (e.kind === 'personal') m.personalSpend += e.amount;
        if (e.kind === 'for_other') { m.thirdPartySpend += e.amount; m.commission += e.commission; }
        if (e.kind === 'reimbursement') m.reimbursements += e.amount;
        if (e.kind === 'cashback_card' || e.kind === 'cashback_cash') m.cashback += e.amount;
        if (e.kind === 'card_fee') m.cardFees += e.amount;
      }
    }
    if (cash !== null) cash += cashDelta;
    if (e.cardId) {
      const current = debts.get(e.cardId);
      if (typeof current === 'number') debts.set(e.cardId, current + debtDelta);
    }
  }
  const cards = ledger.cards.map(card => {
    const m = monthlyByCard.get(card.id)!;
    m.netCashback = m.cashback - m.commission - m.cardFees;
    return { card, outstanding: debts.get(card.id) ?? null, monthly: m };
  });
  const knownDebt = cards.reduce((sum, c) => sum + Math.max(0, c.outstanding ?? 0), 0);
  const estimatedDebt = cards.filter(c => c.card.debtBasis === 'used-limit' && c.outstanding !== null).reduce((sum, c) => sum + Math.max(0, c.outstanding ?? 0), 0);
  const missingDebt = cards.filter(c => c.outstanding === null).length;
  const receivables = ledger.entries.filter(e => e.kind === 'for_other' || e.kind === 'opening_receivable').map(entry => {
    const expected = entry.amount - entry.commission;
    const paid = received.get(entry.id) ?? 0;
    return { entry, expected, received: paid, remaining: expected - paid };
  });
  const outstandingReceivables = receivables.reduce((sum, r) => sum + r.remaining, 0);
  const freeCash = cash === null || missingDebt > 0 || cards.length === 0 ? null : cash - knownDebt;
  monthly.netCashback = monthly.cashback - monthly.commission - monthly.cardFees;
  return { cash, cards, knownDebt, missingDebt, estimatedDebt, receivables, outstandingReceivables, freeCash, afterReceivables: freeCash === null ? null : freeCash + outstandingReceivables, monthly };
}
