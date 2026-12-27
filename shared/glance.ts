import type { DebtBasis } from './domain.js';

// Deliberately not the ledger DTO. No transaction notes, IDs, profile metadata,
// credentials, or backup contents are part of the read-only capability.
export interface GlanceCard {
  name: string;
  outstanding: number | null;
  debtBasis: DebtBasis;
  dueDate: string | null;
  dueAmount: number | null;
  dueAsOf: string | null;
}
export interface GlanceOverview {
  asOf: string;
  openingDate: string;
  cash: number | null;
  freeCash: number | null;
  afterReceivables: number | null;
  knownDebt: number;
  missingDebt: number;
  estimatedDebt: number;
  outstandingReceivables: number;
  cardCount: number;
  personalSpend: number;
  monthlyPersonalBudget: number | null;
  netCashback: number;
  cards: GlanceCard[];
}
