import type { DebtBasis, CreditProfit } from './domain.js';
import type { PaymentSchedule, RewardProgress } from './tracking.js';

// Deliberately not the ledger DTO. No transaction notes, IDs, profile metadata,
// credentials, or backup contents are part of the read-only capability.
export interface GlanceCard {
  name: string;
  outstanding: number | null;
  debtBasis: DebtBasis;
  dueDate: string | null;
  dueAmount: number | null;
  dueAsOf: string | null;
  schedule?: PaymentSchedule;
  rewardProgress?: RewardProgress;
}
export interface GlanceOverview {
  asOf: string;
  openingDate: string;
  cash: number | null;
  freeCash: number | null;
  netLedgerAssets?: number | null;
  outstandingSelfFunding?: number;
  selfFundingSurplus?: number;
  creditProfit?: CreditProfit;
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
  // Only aggregate observed/estimated cashback, never reward facts or policies.
  rewardSummary?: { trackedCards: number; completeCards: number; directCompleteCards: number; cashbackEstimate: number | null; pointsCards: number };
}
