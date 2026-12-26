import { ImapFlow } from "imapflow";
import type { Config } from "./config.js";
import { Store, DomainError } from "./store.js";
import { importDocument, MAX_IMPORT_BYTES } from "./imports.js";
import { extractStatement } from "./parser.js";

export class MailboxWorker {
  private busy = false;
  constructor(
    private store: Store,
    private config: Config["imap"],
  ) {}
  async sync() {
    if (!this.config) throw new DomainError(400, "Chưa cấu hình hộp thư IMAP");
    if (this.busy) return { busy: true };
    this.busy = true;
    const c = this.config;
    const client = new ImapFlow({
      host: c.host,
      port: c.port,
      secure: true,
      auth: { user: c.user, pass: c.pass },
      logger: false,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    });
    // Transport errors can also arrive as events outside an awaited command.
    client.on("error", () => client.close());
    try {
      await client.connect();
      const lock = await client.getMailboxLock(c.mailbox, { readOnly: true });
      try {
        if (!client.mailbox) throw new Error("Mailbox unavailable");
        const identity = `${c.host}:${c.user}:${c.mailbox}:${client.mailbox.uidValidity}`;
        const checkpoint = this.store.getSetting("imapCheckpoint", {
          identity: "",
          uid: 0,
        });
        const previous = checkpoint.identity === identity ? checkpoint.uid : 0;
        const found = await client.search(
          { uid: `${previous + 1}:*` },
          { uid: true },
        );
        if (found === false) throw new Error("IMAP search failed");
        const uids = found
          .filter((uid) => uid > previous)
          .sort((a, b) => a - b)
          .slice(0, 20);
        let imported = 0;
        for (const uid of uids) {
          const info = await client.fetchOne(
            uid,
            { size: true },
            { uid: true },
          );
          if (!info) throw new Error("Missing message metadata");
          if ((info.size || 0) > MAX_IMPORT_BYTES) {
            const extracted = extractStatement("");
            const result = this.store.addDraft(
              `imap:${identity}:${uid}`,
              "Email vượt giới hạn 8 MB",
              "Hộp thư sao kê",
              "",
              extracted.candidate,
              ["Email quá lớn. Tải riêng PDF sao kê hoặc nhập tay."],
            );
            if (!result.duplicate) imported++;
          } else {
            const mail = await client.fetchOne(
              uid,
              { source: true },
              { uid: true },
            );
            if (!mail || !mail.source) throw new Error("Missing message");
            const result = await importDocument(
              this.store,
              mail.source,
              "statement.eml",
              "Hộp thư sao kê",
            );
            if (!result.duplicate) imported++;
          }
          this.store.setSetting("imapCheckpoint", { identity, uid });
        }
        this.store.setSetting("lastSync", new Date().toISOString());
        this.store.setSetting("syncError", null);
        return { imported };
      } finally {
        lock.release();
      }
    } catch {
      this.store.setSetting(
        "syncError",
        "Chưa đọc được hộp thư. Kiểm tra kết nối, tài khoản và quyền IMAP.",
      );
      throw new DomainError(
        502,
        "Chưa đọc được hộp thư IMAP. Các sao kê đã lưu vẫn được giữ.",
      );
    } finally {
      try {
        await client.logout();
      } catch {
        client.close();
      }
      this.busy = false;
    }
  }
}
