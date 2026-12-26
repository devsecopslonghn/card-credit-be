import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.js";
import { extractStatement, parseAmount } from "../server/parser.js";
import { importDocument } from "../server/imports.js";
import { localDate, date } from "../shared/domain.js";
import { statementPdf } from "./fixtures.js";

const text =
  "Thẻ: ****1286\nNgày sao kê: 01/12/2026\nHạn thanh toán: 26/12/2026\nTổng dư nợ cuối kỳ: 7.850.000 VND\nThanh toán tối thiểu: 392.500 VND";
function setup() {
  const store = new Store(":memory:");
  const card = store.addCard({
    bank: "VIB",
    name: "Online Plus",
    last4: "1286",
  });
  const input = {
    cardId: card.id,
    statementDate: "2026-11-20",
    dueDate: "2026-12-06",
    amount: 7_850_000,
    minimum: 392_500,
  };
  return { store, card, input };
}
test("Vietnamese email extraction reads whole statement amount, not minimum", () => {
  assert.deepEqual(extractStatement(text), {
    candidate: {
      last4: "1286",
      statementDate: "2026-12-01",
      dueDate: "2026-12-26",
      amount: 7_850_000,
      minimum: 392_500,
    },
    issues: [],
  });
});
test("English labels and VND decimal formatting", () => {
  const { candidate } = extractStatement(
    "Card ending 1234\nStatement date: 01/12/2026\nPayment due date: 26/12/2026\nStatement balance: 7,850,000.00 VND\nMinimum payment: 392,500.00 VND",
  );
  assert.equal(candidate.amount, 7_850_000);
  assert.equal(candidate.minimum, 392_500);
  assert.equal(candidate.last4, "1234");
});
test("ambiguous fields and invalid dates remain unset", () => {
  const result = extractStatement(
    `${text}\nHạn thanh toán: 27/12/2026\nThẻ: ****9999`,
  );
  assert.equal(result.candidate.dueDate, null);
  assert.equal(result.candidate.last4, null);
  assert.equal(
    extractStatement("Hạn thanh toán: 31/02/2026").candidate.dueDate,
    null,
  );
});
test("missing amount cannot be taken from date or next field label", () => {
  for (const raw of [
    "Tổng dư nợ cuối kỳ:\nHạn thanh toán: 26/12/2026",
    "Tổng dư nợ cuối kỳ: 26/12/2026",
    "Tổng dư nợ cuối kỳ: -500.000 VND",
  ])
    assert.equal(extractStatement(raw).candidate.amount, null);
});
test("missing statement date cannot be copied from the due date field", () => {
  const result = extractStatement("Ngày sao kê:\nHạn thanh toán: 26/12/2026");
  assert.equal(result.candidate.statementDate, null);
  assert.equal(result.candidate.dueDate, "2026-12-26");
});
test("foreign currency and malformed amounts are not silently converted", () => {
  assert.equal(extractStatement(text + "\nUSD").candidate.amount, null);
  for (const raw of ["1.23", "-100", "1,234.50", "1e6", "NaN", "1000000000001"])
    assert.equal(parseAmount(raw), null);
  assert.equal(parseAmount("1.234.567,00"), 1_234_567);
  assert.equal(parseAmount("0 VND"), 0);
});
test("calendar date validation and Vietnam midnight", () => {
  assert.equal(date.safeParse("2026-02-29").success, false);
  assert.equal(date.safeParse("2028-02-29").success, true);
  assert.equal(localDate(new Date("2026-12-02T17:01:00Z")), "2026-12-03");
});
test("email import stays a draft, byte duplicates do not duplicate financial data", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  const a = await importDocument(store, Buffer.from(text), "statement.txt");
  const b = await importDocument(store, Buffer.from(text), "other-name.txt");
  assert.equal(a.id, b.id);
  assert.equal(b.duplicate, true);
  assert.equal(store.drafts().length, 1);
  assert.equal(store.statements().length, 0);
});
test("EML HTML is converted to text without fetching remote resources", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  const eml =
    'From: bank@example.test\r\nSubject: Statement\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Statement balance: 1,500,000 VND</p><img src="https://evil.test/tracker"><script>alert(1)</script>';
  await importDocument(store, Buffer.from(eml), "statement.eml");
  assert.equal(store.drafts()[0].candidate.amount, 1_500_000);
  assert.doesNotMatch(store.drafts()[0].sourceText, /<img|<script|alert\(1\)/);
});
test("bad PDF returns an actionable error without storing password", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  await assert.rejects(
    importDocument(
      store,
      Buffer.from("not pdf"),
      "statement.pdf",
      "File",
      "secret-password",
    ),
    /Không đọc được PDF/,
  );
  assert.equal(store.drafts().length, 0);
});
test("a real PDF extracts date, amount and card number into a pending draft", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  await importDocument(store, statementPdf(), "statement.pdf");
  const d = store.drafts()[0];
  assert.equal(d.status, "pending");
  assert.equal(d.candidate.amount, 1_250_000);
  assert.equal(d.candidate.last4, "1286");
  assert.equal(d.candidate.dueDate, "2026-12-26");
});
test("draft confirmation and conflict are atomic; original statement survives", async (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  const first = store.addStatement(input);
  const d = await importDocument(store, Buffer.from(text), "statement.txt");
  assert.throws(
    () => store.confirmDraft(d.id, { ...input, amount: 8_000_000 }),
    /đã có sao kê khác/,
  );
  assert.equal(store.drafts()[0].status, "pending");
  assert.equal(store.statement(first.id).amount, input.amount);
  assert.equal(store.confirmDraft(d.id, input).id, first.id);
  assert.equal(store.statements().length, 1);
});
test("unknown card, invalid money and date ordering cannot create a statement", (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  for (const patch of [
    { cardId: "missing" },
    { amount: -1 },
    { amount: 1.1 },
    { dueDate: "2026-11-01" },
    { minimum: 9_000_000 },
  ])
    assert.throws(() => store.addStatement({ ...input, ...patch }));
  assert.equal(store.statements().length, 0);
});
test("unreconciled overlapping balances on one card cannot be counted twice", (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  store.addStatement(input);
  assert.throws(
    () =>
      store.addStatement({
        ...input,
        statementDate: "2026-12-20",
        dueDate: "2027-01-06",
      }),
    /không cộng trùng/,
  );
  assert.equal(store.statements().length, 1);
});
test("partial payment, same-request retry, full payment and undo preserve totals", (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  const s = store.addStatement(input),
    paid = {
      amount: 2_000_000,
      paidOn: "2026-12-01",
      requestId: "request-one",
      note: "",
    };
  const first = store.addPayment(s.id, paid, "2026-12-03");
  assert.equal(store.addPayment(s.id, paid, "2026-12-03").id, first.id);
  assert.equal(store.statement(s.id).remaining, 5_850_000);
  assert.throws(
    () => store.addPayment(s.id, { ...paid, amount: 1 }, "2026-12-03"),
    /Mã yêu cầu/,
  );
  store.addPayment(
    s.id,
    { ...paid, amount: 5_850_000, requestId: "request-two" },
    "2026-12-03",
  );
  assert.equal(store.statement(s.id).remaining, 0);
  store.voidPayment(first.id);
  store.voidPayment(first.id);
  assert.equal(store.statement(s.id).remaining, 2_000_000);
  assert.equal(store.payments(s.id).length, 2);
});
test("invalid, future, early and over-limit payments leave balances unchanged", (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  const s = store.addStatement(input),
    p = { amount: 1, paidOn: "2026-12-01", requestId: "request-one" };
  for (const patch of [
    { amount: 0 },
    { amount: 8_000_000 },
    { paidOn: "2027-01-01" },
    { paidOn: "2026-01-01" },
  ])
    assert.throws(() =>
      store.addPayment(s.id, { ...p, ...patch }, "2026-12-03"),
    );
  assert.equal(store.statement(s.id).remaining, input.amount);
});
test("undoing a historical payment cannot silently duplicate a carried balance", (t) => {
  const { store, input } = setup();
  t.after(() => store.close());
  const first = store.addStatement(input);
  const p = store.addPayment(
    first.id,
    {
      amount: input.amount,
      paidOn: "2026-12-01",
      requestId: "historical-payment",
    },
    "2026-12-03",
  );
  store.addStatement({
    ...input,
    statementDate: "2026-12-02",
    dueDate: "2026-12-26",
  });
  assert.throws(() => store.voidPayment(p.id), /đối chiếu dư nợ/);
  assert.equal(store.statement(first.id).remaining, 0);
});
test("data survives reopening the SQLite file", () => {
  const dir = mkdtempSync(join(tmpdir(), "card-credit-"));
  try {
    const path = join(dir, "db.sqlite");
    const first = new Store(path);
    first.addCard({ bank: "HSBC", name: "Visa", last4: "1234" });
    first.close();
    const second = new Store(path);
    assert.equal(second.cards()[0].last4, "1234");
    second.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("invalid labels never borrow another amount or date from the next row", () => {
  const { candidate } = extractStatement(
    "Statement balance: -30,000\n1200000\nStatement date: 31/02/2026\n01/12/2026\nDue date: 07/12/2026 or 08/12/2026",
  );
  assert.equal(candidate.amount, null);
  assert.equal(candidate.statementDate, null);
  assert.equal(candidate.dueDate, null);
  assert.equal(extractStatement(text.normalize("NFD")).candidate.amount, 7_850_000);
  assert.equal(extractStatement(text + "\nusd").candidate.amount, null);
});

test("enabled reminders require a recipient", (t) => {
  const { store } = setup();
  t.after(() => store.close());
  assert.throws(() => store.savePreferences({ recipient: "", remindersEnabled: true }), /email/);
  assert.equal(store.preferences().remindersEnabled, false);
});

test("HTML email table keeps fields separate and discards non-visible content", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  const body = "<style>Statement balance: 42</style><table><tr><td>Statement balance</td><td>3,000,000&nbsp;VND</td></tr><tr><td>Due date</td><td>31/12/2026</td></tr></table>";
  await importDocument(store, Buffer.from("Content-Type: text/html; charset=utf-8\r\n\r\n" + body), "test.eml");
  const { candidate, sourceText } = store.drafts()[0];
  assert.equal(candidate.amount, 3_000_000);
  assert.equal(candidate.dueDate, "2026-12-31");
  assert.doesNotMatch(sourceText, /42/);
});
