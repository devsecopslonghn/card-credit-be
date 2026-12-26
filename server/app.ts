import Fastify from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { Store, DomainError } from "./store.js";
import type { Config } from "./config.js";
import { registerAuth } from "./auth.js";
import { importDocument, MAX_IMPORT_BYTES } from "./imports.js";
import { localDate, type AppState } from "../shared/domain.js";
import { ReminderWorker, type SendMail } from "./reminders.js";
import { MailboxWorker } from "./mailbox.js";

export async function buildApp(
  config: Config,
  store: Store,
  sendMail: SendMail | null = null,
) {
  const app = Fastify({
    logger: false,
    bodyLimit: 200_000,
    requestTimeout: 60_000,
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 180, timeWindow: "1 minute" });
  await app.register(multipart, {
    limits: {
      fileSize: MAX_IMPORT_BYTES,
      files: 1,
      fields: 2,
      parts: 3,
      fieldSize: 1024,
    },
  });
  await registerAuth(app, store, config);
  const reminders = new ReminderWorker(store, config.demo ? null : sendMail);
  const mailbox = new MailboxWorker(store, config.demo ? null : config.imap);
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError)
      return reply
        .code(400)
        .send({ message: error.issues.map((issue) =>
          issue.code === "custom" ? issue.message : "Thông tin chưa hợp lệ. Kiểm tra lại các trường đã nhập.",
        ).join(" ") });
    if (error instanceof DomainError)
      return reply.code(error.statusCode).send({ message: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500)
      return reply
        .code(status)
        .send({
          message:
            status === 429
              ? "Thử lại sau một chút."
              : "Yêu cầu không hợp lệ hoặc file vượt giới hạn.",
        });
    return reply
      .code(500)
      .send({
        message: "Không xử lý được yêu cầu. Dữ liệu đã lưu được giữ nguyên.",
      });
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "same-origin");
    reply.header(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
  });
  app.get("/api/health", async () => ({ ok: true, version: "2.0.0" }));
  app.get(
    "/api/state",
    async (): Promise<AppState> => ({
      cards: store.cards(),
      statements: store.statements(),
      drafts: store.drafts(),
      preferences: store.preferences(),
      deliveries: store.deliveries(),
      today: localDate(),
      demo: config.demo,
      integration: {
        smtp: !!config.smtp,
        imap: !!config.imap,
        lastSync: store.getSetting("lastSync", null),
        syncError: store.getSetting("syncError", null),
      },
    }),
  );
  app.post("/api/cards", async (req, reply) => reply.type("application/json; charset=utf-8").send(store.addCard(req.body)));
  app.post("/api/statements", async (req) => store.addStatement(req.body));
  app.post<{ Params: { id: string } }>("/api/drafts/:id/confirm", async (req) =>
    store.confirmDraft(req.params.id, req.body),
  );
  app.post<{ Params: { id: string } }>(
    "/api/drafts/:id/dismiss",
    async (req) => {
      store.dismissDraft(req.params.id);
      return { ok: true };
    },
  );
  app.post(
    "/api/import/text",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req) => {
      const body = z
        .object({ text: z.string().trim().min(1).max(100_000) })
        .parse(req.body);
      return importDocument(
        store,
        Buffer.from(body.text),
        "Nội dung sao kê.txt",
      );
    },
  );
  app.post(
    "/api/import/file",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      let data: Buffer | undefined,
        filename = "",
        password: string | undefined;
      for await (const part of req.parts()) {
        if (part.type === "file") {
          data = await part.toBuffer();
          filename = part.filename;
        } else if (part.fieldname === "password") password = String(part.value);
      }
      if (!data) throw new DomainError(400, "Chưa chọn file");
      return importDocument(store, data, filename, "File đã tải lên", password);
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/statements/:id/payments",
    async (req) => store.payments(req.params.id),
  );
  app.post<{ Params: { id: string } }>(
    "/api/statements/:id/payments",
    async (req) => store.addPayment(req.params.id, req.body, localDate()),
  );
  app.post<{ Params: { id: string } }>(
    "/api/payments/:id/void",
    async (req) => {
      store.voidPayment(req.params.id);
      return { ok: true };
    },
  );
  app.put("/api/preferences", async (req, reply) => reply.type("application/json; charset=utf-8").send(store.savePreferences(req.body)));
  app.post("/api/mailbox/sync", async () => mailbox.sync());
  app.post("/api/reminders/run", async () => {
    if (!config.smtp)
      throw new DomainError(400, "Chưa cấu hình SMTP để gửi nhắc hạn");
    if (!store.preferences().remindersEnabled)
      throw new DomainError(400, "Lời nhắc đang tắt. Hãy bật và lưu cài đặt trước.");
    await reminders.run();
    return { ok: true };
  });
  return { app, reminders, mailbox };
}
