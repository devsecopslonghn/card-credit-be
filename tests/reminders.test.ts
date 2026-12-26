import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../server/store.js";
import {
  ReminderWorker,
  reminderEligible,
  type SendMail,
} from "../server/reminders.js";
const morning = new Date("2026-12-03T02:00:00Z");
function setup() {
  const store = new Store(":memory:");
  const card = store.addCard({ name: "Visa", bank: "VIB", last4: "1234" });
  const s = store.addStatement({
    cardId: card.id,
    statementDate: "2026-11-20",
    dueDate: "2026-12-06",
    amount: 1_000_000,
  });
  store.savePreferences({
    recipient: "owner@example.test",
    remindersEnabled: true,
  });
  return { store, s };
}
test("schedule covers 7/3/1/0 and overdue, not other days or paid statements", (t) => {
  const { store, s } = setup();
  t.after(() => store.close());
  for (const days of [-3, -1, 0, 1, 3, 7]) {
    const today = new Date(Date.parse(s.dueDate) - days * 86400000)
      .toISOString()
      .slice(0, 10);
    assert.equal(reminderEligible(s, today), true);
  }
  assert.equal(reminderEligible(s, "2026-12-02"), false);
  assert.equal(reminderEligible({ ...s, remaining: 0 }, "2026-12-03"), false);
});
test("waits until 9am Vietnam; repeated runs and worker recreation do not resend", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  const mails: unknown[] = [];
  const send: SendMail = async (m) => {
    mails.push(m);
  };
  const worker = new ReminderWorker(store, send);
  await worker.run(new Date("2026-12-03T01:59:00Z"));
  assert.equal(mails.length, 0);
  await worker.run(morning);
  await worker.run(morning);
  await new ReminderWorker(store, send).run(morning);
  assert.equal(mails.length, 1);
  assert.equal(store.deliveries()[0].status, "sent");
});
test("partial payment changes reminder amount", async (t) => {
  const { store, s } = setup();
  t.after(() => store.close());
  let content = "";
  store.addPayment(
    s.id,
    { amount: 400_000, paidOn: "2026-12-03", requestId: "partial-payment" },
    "2026-12-03",
  );
  await new ReminderWorker(store, async (m) => {
    content = m.text;
  }).run(morning);
  assert.match(content, /600\.000/);
  assert.doesNotMatch(content, /1\.000\.000/);
});
test("SMTP retries with stable message ID; full payment cancels pending reminder", async (t) => {
  const { store, s } = setup();
  t.after(() => store.close());
  const ids: string[] = [];
  const worker = new ReminderWorker(store, async (m) => {
    ids.push(m.messageId);
    throw new Error("provider password must not leak");
  });
  await worker.run(morning);
  assert.equal(store.deliveries()[0].status, "pending");
  assert.doesNotMatch(store.deliveries()[0].error!, /password/);
  await worker.run(new Date(morning.getTime() + 60000));
  assert.equal(ids.length, 1);
  await worker.run(new Date(morning.getTime() + 300000));
  assert.equal(ids[0], ids[1]);
  store.addPayment(
    s.id,
    { amount: 1_000_000, paidOn: "2026-12-03", requestId: "full-payment" },
    "2026-12-03",
  );
  await worker.run(new Date(morning.getTime() + 1000000));
  assert.equal(ids.length, 2);
  assert.equal(store.deliveries()[0].status, "cancelled");
});
test("new day cancels old pending digest instead of duplicating reminders", async (t) => {
  const { store, s } = setup();
  t.after(() => store.close());
  // Overdue every day.
  store.db
    .prepare("UPDATE statements SET dueDate=? WHERE id=?")
    .run("2026-12-01", s.id);
  await new ReminderWorker(store, async () => {
    throw new Error("offline");
  }).run(morning);
  let sent = 0;
  await new ReminderWorker(store, async () => {
    sent++;
  }).run(new Date("2026-12-04T02:00:00Z"));
  assert.equal(sent, 1);
  assert.equal(
    store.deliveries().filter((d) => d.status === "cancelled").length,
    1,
  );
});
test("disabled settings or no SMTP cannot produce delivery records", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  await new ReminderWorker(store, null).run(morning);
  store.savePreferences({
    recipient: "owner@example.test",
    remindersEnabled: false,
  });
  await new ReminderWorker(store, async () => {
    assert.fail("must not send");
  }).run(morning);
  assert.equal(store.deliveries().length, 0);
});

test("five failures stop retrying, muted settings pause queued mail", async (t) => {
  const { store } = setup();
  t.after(() => store.close());
  const worker = new ReminderWorker(store, async () => { throw new Error("offline"); });
  const run = (minutes: number) => worker.run(new Date(morning.getTime() + minutes * 60000));
  await run(0);
  const prefs = store.preferences();
  store.savePreferences({ ...prefs, remindersEnabled: false });
  await run(5);
  assert.equal(store.deliveries()[0].attempts, 1);
  store.savePreferences(prefs);
  for (const minute of [6, 16, 36, 76, 160]) await run(minute);
  assert.equal(store.deliveries()[0].status, "failed");
  assert.equal(store.deliveries()[0].attempts, 5);
});
