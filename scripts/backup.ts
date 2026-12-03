import { DatabaseSync, backup } from "node:sqlite";
import { resolve, dirname } from "node:path";
import { mkdirSync, existsSync, chmodSync } from "node:fs";
const target = process.argv[2];
if (!target)
  throw new Error("Cách dùng: npm run backup -- ./backups/ten-file.sqlite");
const source = resolve(
  process.env.DATABASE_PATH || "./data/card-credit.sqlite",
);
if (resolve(target) === source || existsSync(target))
  throw new Error("File đích phải mới và khác cơ sở dữ liệu đang dùng.");
mkdirSync(dirname(resolve(target)), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(source, { readOnly: true });
try {
  await backup(db, target);
  chmodSync(target, 0o600);
  console.log("Đã tạo bản backup SQLite nhất quán.");
} finally {
  db.close();
}
