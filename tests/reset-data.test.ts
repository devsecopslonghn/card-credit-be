import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../server/store.js";
import { readConfig } from "../server/config.js";
import { seedDemo } from "../server/demo.js";

test("reset empties application records and retains a readable pre-reset backup", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "card-credit-reset-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "data.sqlite");
  const store = new Store(file);
  seedDemo(store);
  store.setSetting("lastSync", "sample");
  store.close();
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/reset-data.ts"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_PATH: file,
        RESET_BACKUP_DIR: join(dir, "backups"),
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.clean, true);
  assert.equal(report.before.cards, 3);
  assert.ok(Object.values(report.after).every((n) => n === 0));
  const copy = new Store(report.backup);
  assert.equal(copy.cards().length, 3);
  assert.equal(copy.statements().length, 3);
  copy.close();
  const fresh = new Store(file);
  assert.equal(fresh.cards().length, 0);
  assert.equal(fresh.statements().length, 0);
  assert.equal(fresh.drafts().length, 0);
  assert.equal(fresh.preferences().remindersEnabled, false);
  fresh.close();
});

test("reset refuses an unrelated SQLite schema without deleting its records", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "card-credit-unrelated-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "unrelated.sqlite");
  const db = new DatabaseSync(file);
  db.exec(
    "CREATE TABLE example(value TEXT); INSERT INTO example VALUES('keep');",
  );
  db.close();
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/reset-data.ts"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_PATH: file,
        RESET_BACKUP_DIR: join(dir, "backups"),
      },
    },
  );
  assert.notEqual(result.status, 0);
  const after = new DatabaseSync(file);
  assert.equal(after.prepare("SELECT COUNT(*) AS n FROM example").get()!.n, 1);
  after.close();
});

test("demo defaults to empty and sample seed requires an explicit demo-only flag", () => {
  assert.equal(readConfig({ DEMO_MODE: "true" }).seedDemoData, false);
  assert.equal(
    readConfig({ DEMO_MODE: "true", SEED_DEMO_DATA: "true" }).seedDemoData,
    true,
  );
  assert.throws(
    () => readConfig({ SEED_DEMO_DATA: "true" }),
    /chỉ được dùng trong demo/,
  );
});
