import { randomUUID } from "node:crypto";
import { Store } from "./store.js";
import {
  daysUntil,
  localDate,
  formatMoney,
  formatDate,
  TIMEZONE,
  type Statement,
} from "../shared/domain.js";

export type SendMail = (mail: {
  to: string;
  subject: string;
  text: string;
  messageId: string;
}) => Promise<void>;
export function reminderEligible(s: Statement, today: string) {
  const days = daysUntil(s.dueDate, today);
  return s.remaining > 0 && ([7, 3, 1, 0].includes(days) || days < 0);
}
export class ReminderWorker {
  private busy = false;
  constructor(
    private store: Store,
    private send: SendMail | null,
  ) {}
  async run(now = new Date()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const prefs = this.store.preferences();
      if (!prefs.remindersEnabled || !prefs.recipient || !this.send) return;
      const today = localDate(now);
      const hour = Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: TIMEZONE,
          hour: "2-digit",
          hourCycle: "h23",
        }).format(now),
      );
      if (hour < 9) return;
      this.store.transaction(() => {
        // Yesterday's delayed digest must not be sent alongside today's new digest.
        this.store.db
          .prepare(
            "UPDATE outbox SET status='cancelled' WHERE status='pending' AND id IN (SELECT deliveryId FROM reminder_items GROUP BY deliveryId HAVING MAX(day)<?)",
          )
          .run(today);
        const eligible = this.store
          .statements()
          .filter(
            (s) =>
              reminderEligible(s, today) &&
              !this.store.db
                .prepare(
                  "SELECT 1 FROM reminder_items WHERE statementId=? AND dueDate=? AND day=?",
                )
                .get(s.id, s.dueDate, today),
          );
        if (!eligible.length) return;
        const id = randomUUID();
        this.store.db
          .prepare("INSERT INTO outbox(id,createdAt) VALUES(?,?)")
          .run(id, now.toISOString());
        for (const s of eligible)
          this.store.db
            .prepare("INSERT INTO reminder_items VALUES(?,?,?,?)")
            .run(id, s.id, s.dueDate, today);
      });
      const queue = this.store.db
        .prepare(
          "SELECT id,attempts FROM outbox WHERE status='pending' AND nextAttemptAt<=? ORDER BY rowid LIMIT 10",
        )
        .all(now.getTime()) as Array<{ id: string; attempts: number }>;
      for (const item of queue) {
        // Settings may have changed during an earlier SMTP request.
        const current = this.store.preferences();
        if (!current.remindersEnabled || !current.recipient) break;
        const refs = this.store.db
          .prepare(
            "SELECT statementId,dueDate FROM reminder_items WHERE deliveryId=?",
          )
          .all(item.id);
        const live = this.store
          .statements()
          .filter(
            (s) =>
              s.remaining > 0 &&
              refs.some(
                (r) => r.statementId === s.id && r.dueDate === s.dueDate,
              ),
          );
        if (!live.length) {
          this.store.db
            .prepare("UPDATE outbox SET status='cancelled' WHERE id=?")
            .run(item.id);
          continue;
        }
        const total = live.reduce((sum, s) => sum + s.remaining, 0);
        const text = [
          "Card Credit · Nhắc thanh toán",
          "",
          ...live.map(
            (s) =>
              `${s.bank} · ${s.cardName} ••${s.last4}\nCòn phải trả: ${formatMoney(s.remaining)}\nHạn trả: ${formatDate(s.dueDate)}${s.dueDate < today ? " (đã quá hạn)" : ""}\n`,
          ),
          `Tổng còn phải trả trong email này: ${formatMoney(total)}`,
          "",
          "Đây là số còn trả theo sao kê và các thanh toán bạn đã ghi nhận trong app.",
          "Nếu đã thanh toán tại ngân hàng, hãy cập nhật trong Card Credit để dừng nhắc.",
        ].join("\n");
        try {
          await this.send({
            to: current.recipient,
            subject: `Card Credit · ${live.length} khoản cần trả · ${formatMoney(total)}`,
            text,
            messageId: `<reminder-${item.id}@card-credit.local>`,
          });
          this.store.db
            .prepare(
              "UPDATE outbox SET status='sent',sentAt=?,error=NULL,attempts=attempts+1 WHERE id=?",
            )
            .run(now.toISOString(), item.id);
        } catch {
          const attempts = item.attempts + 1;
          this.store.db
            .prepare(
              "UPDATE outbox SET status=?,attempts=?,error=?,nextAttemptAt=? WHERE id=?",
            )
            .run(
              attempts >= 5 ? "failed" : "pending",
              attempts,
              "Máy chủ email chưa xác nhận gửi. Kiểm tra cấu hình SMTP.",
              now.getTime() + 300_000 * 2 ** (attempts - 1),
              item.id,
            );
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
