import { DatabaseSync, backup } from "node:sqlite";
import { existsSync, mkdirSync, chmodSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

// CLI only: stop the application before running. No HTTP reset endpoint is exposed.
const source = process.env.DATABASE_PATH;
if (!source || !existsSync(source))
  throw new Error("Cần DATABASE_PATH trỏ tới database hiện có.");
const tables = [
  "cards",
  "drafts",
  "statements",
  "payments",
  "settings",
  "sessions",
  "outbox",
  "reminder_items",
].sort();
const db = new DatabaseSync(resolve(source));
try {
  const actual = db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((r) => r.name);
  if (JSON.stringify(actual) !== JSON.stringify(tables))
    throw new Error("Schema không đúng Card Credit v2; không xóa dữ liệu.");
  const counts = (database: DatabaseSync) =>
    Object.fromEntries(
      tables.map((table) => [
        table,
        Number(
          database.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get()!
            .count,
        ),
      ]),
    );
  const before = counts(db);
  const directory = resolve(process.env.RESET_BACKUP_DIR || "./backups");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = join(
    directory,
    `sqlite-before-reset-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID().slice(0, 8)}.sqlite`,
  );
  await backup(db, target);
  chmodSync(target, 0o600);
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    if (JSON.stringify(counts(copy)) !== JSON.stringify(before))
      throw new Error("Backup không khớp; không xóa dữ liệu.");
    if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw new Error("Backup lỗi integrity; không xóa dữ liệu.");
  } finally {
    copy.close();
  }
  db.exec("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; BEGIN IMMEDIATE;");
  try {
    for (const name of [
      "reminder_items",
      "outbox",
      "payments",
      "statements",
      "drafts",
      "cards",
      "sessions",
      "settings",
    ])
      db.exec(`DELETE FROM "${name}"`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
  const after = counts(db);
  if (Object.values(after).some((n) => n !== 0))
    throw new Error("Dữ liệu chưa rỗng sau reset.");
  console.log(
    JSON.stringify(
      {
        database: resolve(source),
        backup: target,
        backupSha256: createHash("sha256")
          .update(readFileSync(target))
          .digest("hex"),
        before,
        after,
        clean: true,
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
}
