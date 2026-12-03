import { Store } from "./store.js";
import { localDate } from "../shared/domain.js";
import { extractStatement } from "./parser.js";
export function seedDemo(store: Store, now = new Date()) {
  if (store.cards().length) return;
  const today = localDate(now);
  const day = (offset: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const cards = [
    store.addCard({ name: "Online Plus", bank: "VIB", last4: "1286" }),
    store.addCard({
      name: "Visa Signature",
      bank: "Techcombank",
      last4: "9032",
    }),
    store.addCard({ name: "Visa Platinum", bank: "HSBC", last4: "6418" }),
  ];
  const s = store.addStatement({
    cardId: cards[0].id,
    statementDate: day(-20),
    dueDate: day(3),
    amount: 7_850_000,
    minimum: 392_500,
  });
  store.addPayment(
    s.id,
    {
      amount: 2_000_000,
      paidOn: day(-1),
      requestId: "demo-payment-1",
      note: "Thanh toán đợt 1",
    },
    today,
  );
  store.addStatement({
    cardId: cards[1].id,
    statementDate: day(-15),
    dueDate: day(10),
    amount: 4_200_000,
    minimum: 210_000,
  });
  const paid = store.addStatement({
    cardId: cards[2].id,
    statementDate: day(-25),
    dueDate: day(-2),
    amount: 3_500_000,
  });
  store.addPayment(
    paid.id,
    {
      amount: 3_500_000,
      paidOn: day(-3),
      requestId: "demo-payment-2",
      note: "",
    },
    today,
  );
  const text = `HSBC · Sao kê thẻ tín dụng\nThẻ: ****6418\nNgày sao kê: ${day(-1)}\nHạn thanh toán: ${day(24)}\nTổng dư nợ cuối kỳ: 2.650.000 VND\nThanh toán tối thiểu: 132.500 VND`;
  const extracted = extractStatement(text);
  store.addDraft(
    "demo-draft",
    "Sao kê mới từ HSBC",
    "Dữ liệu minh họa",
    text,
    extracted.candidate,
    extracted.issues,
  );
}
