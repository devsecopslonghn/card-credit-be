import { z } from "zod";

export const TIMEZONE = "Asia/Ho_Chi_Minh";
export const money = z.number().int().min(0).max(1_000_000_000_000);
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return (
      Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
    );
  }, "Ngày không tồn tại");
export const cardInput = z.object({
  name: z.string().trim().min(1).max(80),
  bank: z.string().trim().min(1).max(60),
  last4: z.string().regex(/^\d{4}$/, "Nhập đúng bốn số cuối"),
});
export const statementInput = z
  .object({
    cardId: z.string().min(1),
    statementDate: date,
    dueDate: date,
    amount: money,
    minimum: money.nullable().default(null),
  })
  .refine((x) => x.dueDate >= x.statementDate, {
    message: "Hạn trả phải từ ngày sao kê trở đi",
    path: ["dueDate"],
  })
  .refine((x) => x.minimum === null || x.minimum <= x.amount, {
    message: "Mức tối thiểu vượt số tiền sao kê",
    path: ["minimum"],
  });
export const paymentInput = z.object({
  amount: money.refine((x) => x > 0),
  paidOn: date,
  note: z.string().trim().max(300).default(""),
  requestId: z.string().min(8).max(100),
});
export const preferencesInput = z.object({
  recipient: z.union([z.email(), z.literal("")]),
  remindersEnabled: z.boolean(),
});
export type Card = z.infer<typeof cardInput> & {
  id: string;
  createdAt: string;
};
export type StatementInput = z.infer<typeof statementInput>;
export type Payment = {
  id: string;
  statementId: string;
  amount: number;
  paidOn: string;
  note: string;
  voidedAt: string | null;
};
export type Statement = StatementInput & {
  id: string;
  cardName: string;
  bank: string;
  last4: string;
  paid: number;
  remaining: number;
  sourceId: string | null;
  createdAt: string;
};
export type Candidate = {
  last4: string | null;
  statementDate: string | null;
  dueDate: string | null;
  amount: number | null;
  minimum: number | null;
};
export type Draft = {
  id: string;
  title: string;
  origin: string;
  sourceText: string;
  candidate: Candidate;
  issues: string[];
  status: "pending" | "confirmed" | "dismissed";
  statementId: string | null;
  createdAt: string;
};
export type Preferences = z.infer<typeof preferencesInput>;
export type Delivery = {
  id: string;
  status: string;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  error: string | null;
};
export type AppState = {
  cards: Card[];
  statements: Statement[];
  drafts: Draft[];
  preferences: Preferences;
  deliveries: Delivery[];
  today: string;
  demo: boolean;
  integration: {
    smtp: boolean;
    imap: boolean;
    lastSync: string | null;
    syncError: string | null;
  };
};

export function localDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function daysUntil(dueDate: string, today: string) {
  return Math.round(
    (Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86_400_000,
  );
}
export function formatMoney(value: number) {
  return new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(value);
}
export function formatDate(value: string) {
  return value.split("-").reverse().join("/");
}
export function statusOf(s: Statement, today: string) {
  if (s.remaining === 0) return "paid";
  if (s.dueDate < today) return "overdue";
  if (daysUntil(s.dueDate, today) <= 7) return "soon";
  return "upcoming";
}
