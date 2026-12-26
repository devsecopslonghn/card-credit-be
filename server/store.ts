import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  cardInput,
  statementInput,
  paymentInput,
  preferencesInput,
  type Card,
  type Statement,
  type Draft,
  type Candidate,
  type Preferences,
  type Payment,
  type Delivery,
} from "../shared/domain.js";

export class DomainError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:")
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, name TEXT NOT NULL, bank TEXT NOT NULL, last4 TEXT NOT NULL, createdAt TEXT NOT NULL, UNIQUE(bank,last4));
      CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, title TEXT NOT NULL, origin TEXT NOT NULL, sourceText TEXT NOT NULL, candidate TEXT NOT NULL, issues TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', statementId TEXT, createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS statements(id TEXT PRIMARY KEY, cardId TEXT NOT NULL REFERENCES cards(id), statementDate TEXT NOT NULL, dueDate TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>=0), minimum INTEGER, sourceId TEXT REFERENCES drafts(id), createdAt TEXT NOT NULL, UNIQUE(cardId,statementDate));
      CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, statementId TEXT NOT NULL REFERENCES statements(id), amount INTEGER NOT NULL CHECK(amount>0), paidOn TEXT NOT NULL, note TEXT NOT NULL, requestId TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, voidedAt TEXT);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,expiresAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,createdAt TEXT NOT NULL,sentAt TEXT,error TEXT,nextAttemptAt INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS reminder_items(deliveryId TEXT NOT NULL REFERENCES outbox(id), statementId TEXT NOT NULL REFERENCES statements(id), dueDate TEXT NOT NULL, day TEXT NOT NULL, UNIQUE(statementId,dueDate,day));
      CREATE INDEX IF NOT EXISTS statements_due ON statements(dueDate);
      CREATE INDEX IF NOT EXISTS payments_statement ON payments(statementId);
      PRAGMA user_version=1;`);
  }
  close() {
    this.db.close();
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  getSetting<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key=?")
      .get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }
  setSetting(key: string, value: unknown) {
    this.db
      .prepare(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, JSON.stringify(value));
  }
  preferences(): Preferences {
    return this.getSetting("preferences", {
      recipient: "",
      remindersEnabled: false,
    });
  }
  savePreferences(input: unknown) {
    const value = preferencesInput.parse(input);
    if (value.remindersEnabled && !value.recipient)
      throw new DomainError(400, "Nhập email nhận nhắc trước khi bật lời nhắc.");
    this.setSetting("preferences", value);
    return value;
  }
  cards() {
    return this.db
      .prepare("SELECT * FROM cards ORDER BY createdAt,id")
      .all() as unknown as Card[];
  }
  addCard(input: unknown) {
    const c = cardInput.parse(input);
    if (
      this.cards().some(
        (x) =>
          x.bank.toLowerCase() === c.bank.toLowerCase() && x.last4 === c.last4,
      )
    )
      throw new DomainError(409, "Thẻ này đã được thêm");
    const card: Card = {
      ...c,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare("INSERT INTO cards VALUES(?,?,?,?,?)")
      .run(card.id, card.name, card.bank, card.last4, card.createdAt);
    return card;
  }
  statements() {
    return this.db
      .prepare(
        `SELECT s.*,c.name AS cardName,c.bank,c.last4,COALESCE(SUM(CASE WHEN p.voidedAt IS NULL THEN p.amount ELSE 0 END),0) AS paid,
      s.amount-COALESCE(SUM(CASE WHEN p.voidedAt IS NULL THEN p.amount ELSE 0 END),0) AS remaining
      FROM statements s JOIN cards c ON c.id=s.cardId LEFT JOIN payments p ON p.statementId=s.id
      GROUP BY s.id ORDER BY s.dueDate,s.id`,
      )
      .all() as unknown as Statement[];
  }
  statement(id: string) {
    const s = this.statements().find((x) => x.id === id);
    if (!s) throw new DomainError(404, "Không tìm thấy sao kê");
    return s;
  }
  // Caller holds transaction, so confirming a draft and creating its statement is atomic.
  private insertStatement(input: unknown, sourceId: string | null) {
    const s = statementInput.parse(input);
    if (!this.cards().some((x) => x.id === s.cardId))
      throw new DomainError(404, "Không tìm thấy thẻ");
    const existing = this.statements().find(
      (x) => x.cardId === s.cardId && x.statementDate === s.statementDate,
    );
    if (existing) {
      if (
        existing.amount !== s.amount ||
        existing.dueDate !== s.dueDate ||
        existing.minimum !== s.minimum
      )
        throw new DomainError(
          409,
          "Kỳ này đã có sao kê khác số tiền hoặc hạn trả. Hãy đối chiếu bản gốc; dữ liệu cũ được giữ nguyên.",
        );
      return existing;
    }
    if (
      s.amount > 0 &&
      this.statements().some((x) => x.cardId === s.cardId && x.remaining > 0)
    ) {
      throw new DomainError(
        409,
        "Thẻ còn một sao kê chưa trả đủ. Hãy cập nhật các khoản đã trả trước khi thêm kỳ mới. Nếu ngân hàng chuyển dư nợ cũ sang kỳ mới, cần đối chiếu riêng; bản này chưa hỗ trợ chuyển kỳ và sẽ không cộng trùng dư nợ.",
      );
    }
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO statements VALUES(?,?,?,?,?,?,?,?)")
      .run(
        id,
        s.cardId,
        s.statementDate,
        s.dueDate,
        s.amount,
        s.minimum,
        sourceId,
        new Date().toISOString(),
      );
    return this.statement(id);
  }
  addStatement(input: unknown) {
    return this.transaction(() => this.insertStatement(input, null));
  }
  drafts() {
    const rows = this.db
      .prepare(
        "SELECT id,title,origin,sourceText,candidate,issues,status,statementId,createdAt FROM drafts ORDER BY createdAt DESC,id",
      )
      .all();
    return rows.map((r) => ({
      ...r,
      candidate: JSON.parse(r.candidate as string),
      issues: JSON.parse(r.issues as string),
    })) as Draft[];
  }
  addDraft(
    fingerprint: string,
    title: string,
    origin: string,
    sourceText: string,
    candidate: Candidate,
    issues: string[],
  ) {
    const existing = this.db
      .prepare("SELECT id FROM drafts WHERE fingerprint=?")
      .get(fingerprint);
    if (existing) return { id: existing.id as string, duplicate: true };
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO drafts(id,fingerprint,title,origin,sourceText,candidate,issues,createdAt) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        fingerprint,
        title.slice(0, 200),
        origin.slice(0, 200),
        sourceText.slice(0, 100_000),
        JSON.stringify(candidate),
        JSON.stringify(issues),
        new Date().toISOString(),
      );
    return { id, duplicate: false };
  }
  confirmDraft(id: string, input: unknown) {
    return this.transaction(() => {
      const draft = this.drafts().find((x) => x.id === id);
      if (!draft) throw new DomainError(404, "Không tìm thấy bản nháp");
      if (draft.status !== "pending")
        throw new DomainError(409, "Bản nháp này đã được xử lý");
      const s = this.insertStatement(input, id);
      this.db
        .prepare(
          "UPDATE drafts SET status='confirmed',statementId=? WHERE id=?",
        )
        .run(s.id, id);
      return s;
    });
  }
  dismissDraft(id: string) {
    const result = this.db
      .prepare(
        "UPDATE drafts SET status='dismissed' WHERE id=? AND status='pending'",
      )
      .run(id);
    if (!result.changes)
      throw new DomainError(409, "Bản nháp không còn chờ duyệt");
  }
  payments(statementId: string) {
    this.statement(statementId);
    return this.db
      .prepare(
        "SELECT id,statementId,amount,paidOn,note,voidedAt FROM payments WHERE statementId=? ORDER BY paidOn DESC,rowid DESC",
      )
      .all(statementId) as unknown as Payment[];
  }
  addPayment(statementId: string, input: unknown, today: string) {
    const p = paymentInput.parse(input);
    if (p.paidOn > today)
      throw new DomainError(
        400,
        "Không thể ghi nhận thanh toán trong tương lai",
      );
    const payload = JSON.stringify({
      statementId,
      amount: p.amount,
      paidOn: p.paidOn,
      note: p.note,
    });
    return this.transaction(() => {
      const duplicate = this.db
        .prepare("SELECT id,payload FROM payments WHERE requestId=?")
        .get(p.requestId);
      if (duplicate) {
        if (duplicate.payload !== payload)
          throw new DomainError(
            409,
            "Mã yêu cầu đã dùng cho một khoản thanh toán khác",
          );
        return { id: duplicate.id as string, duplicate: true };
      }
      const s = this.statement(statementId);
      if (p.amount > s.remaining)
        throw new DomainError(400, "Số tiền vượt phần còn phải trả");
      if (p.paidOn < s.statementDate)
        throw new DomainError(400, "Ngày trả phải từ ngày sao kê trở đi");
      const id = randomUUID();
      this.db
        .prepare("INSERT INTO payments VALUES(?,?,?,?,?,?,?,NULL)")
        .run(id, statementId, p.amount, p.paidOn, p.note, p.requestId, payload);
      return { id, duplicate: false };
    });
  }
  voidPayment(id: string) {
    return this.transaction(() => {
      const payment = this.db
        .prepare("SELECT id,statementId,voidedAt FROM payments WHERE id=?")
        .get(id);
      if (!payment) throw new DomainError(404, "Không tìm thấy thanh toán");
      const statement = this.statement(payment.statementId as string);
      if (
        !payment.voidedAt &&
        this.statements().some(
          (s) =>
            s.cardId === statement.cardId &&
            s.id !== statement.id &&
            s.remaining > 0,
        )
      ) {
        throw new DomainError(
          409,
          "Thẻ đã có kỳ khác chưa trả đủ. Cần đối chiếu dư nợ chuyển kỳ trước khi hoàn tác khoản trả cũ.",
        );
      }
      this.db
        .prepare("UPDATE payments SET voidedAt=COALESCE(voidedAt,?) WHERE id=?")
        .run(new Date().toISOString(), id);
    });
  }
  deliveries() {
    return this.db
      .prepare(
        "SELECT id,status,attempts,createdAt,sentAt,error FROM outbox ORDER BY rowid DESC LIMIT 30",
      )
      .all() as unknown as Delivery[];
  }
}
