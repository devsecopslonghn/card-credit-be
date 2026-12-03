import nodemailer from "nodemailer";
import { readConfig } from "./config.js";
import { Store } from "./store.js";
import { buildApp } from "./app.js";
import { seedDemo } from "./demo.js";
const config = readConfig();
const store = new Store(config.database);
if (config.seedDemoData && !store.getSetting("demoSeeded", false)) {
  seedDemo(store);
  store.setSetting("demoSeeded", true);
}
if (!store.preferences().recipient && config.ownerEmail)
  store.savePreferences({
    recipient: config.ownerEmail,
    remindersEnabled: false,
  });
const transport = config.smtp
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      requireTLS: !config.smtp.secure,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
      connectionTimeout: 15000,
      socketTimeout: 30000,
    })
  : null;
const { app, reminders, mailbox } = await buildApp(
  config,
  store,
  transport
    ? async (mail) => {
        const result = await transport.sendMail({
          ...mail,
          from: config.smtp!.from,
        });
        if (result.rejected.length || !result.accepted.length)
          throw new Error("Recipient not accepted");
      }
    : null,
);
await app.listen({ host: config.host, port: config.port });
console.log(
  `Card Credit v2: ${config.origin}${config.demo ? " (demo, email tắt)" : ""}`,
);
let ticks = 0;
const timer = setInterval(() => {
  void reminders
    .run()
    .catch(() => console.error("Reminder worker failed; will retry."));
  if (config.imap && ticks++ % 5 === 0)
    void mailbox
      .sync()
      .catch(() => console.error("Mailbox sync failed; will retry."));
}, 60_000);
timer.unref();
// Workers start immediately, then repeat; failures retain durable state.
void reminders.run().catch(() => console.error("Reminder worker failed."));
if (config.imap)
  void mailbox.sync().catch(() => console.error("Mailbox sync failed."));
let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    await app.close();
    // Process exit closes SQLite; do not close it while an in-flight worker may use it.
    transport?.close();
    process.exit(0);
  });
