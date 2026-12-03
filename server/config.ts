import { z } from "zod";

export type Config = {
  host: string;
  port: number;
  origin: string;
  database: string;
  demo: boolean;
  publicAccess: boolean;
  seedDemoData: boolean;
  passwordHash: string;
  ownerEmail: string;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  } | null;
  imap: {
    host: string;
    port: number;
    user: string;
    pass: string;
    mailbox: string;
  } | null;
};
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const demo = env.DEMO_MODE === "true";
  const publicAccess = env.PUBLIC_ACCESS === "true";
  const seedDemoData = env.SEED_DEMO_DATA === "true";
  if (seedDemoData && !demo)
    throw new Error("SEED_DEMO_DATA chỉ được dùng trong demo.");
  const host = env.HOST || "127.0.0.1";
  const port = z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .parse(env.PORT || 4310);
  const origin = env.APP_ORIGIN || `http://localhost:${port}`;
  const url = new URL(origin);
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin)
    throw new Error("APP_ORIGIN phải là origin HTTP(S), không có path.");
  if (demo && !["127.0.0.1", "::1", "localhost"].includes(host))
    throw new Error("Demo chỉ được bind loopback.");
  const passwordHash = env.OWNER_PASSWORD_HASH || "";
  if (!demo && !publicAccess && !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash))
    throw new Error(
      "Cần OWNER_PASSWORD_HASH hợp lệ. Xem README để tạo mật khẩu.",
    );
  const smtpSet = !!(
    env.SMTP_HOST ||
    env.SMTP_USER ||
    env.SMTP_PASSWORD ||
    env.SMTP_FROM
  );
  const imapSet = !!(env.IMAP_HOST || env.IMAP_USER || env.IMAP_PASSWORD);
  if (
    !demo &&
    smtpSet &&
    !(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && env.SMTP_FROM)
  )
    throw new Error("Cấu hình SMTP chưa đầy đủ.");
  if (
    !demo &&
    imapSet &&
    !(env.IMAP_HOST && env.IMAP_USER && env.IMAP_PASSWORD)
  )
    throw new Error("Cấu hình IMAP chưa đầy đủ.");
  return {
    host,
    port,
    origin,
    database:
      env.DATABASE_PATH ||
      (demo ? "./data/demo.sqlite" : "./data/card-credit.sqlite"),
    demo,
    publicAccess,
    seedDemoData,
    passwordHash,
    ownerEmail: env.OWNER_EMAIL || "",
    smtp:
      !demo && smtpSet
        ? {
            host: env.SMTP_HOST!,
            port: z.coerce
              .number()
              .int()
              .min(1)
              .max(65535)
              .parse(env.SMTP_PORT || 587),
            secure: env.SMTP_SECURE === "true",
            user: env.SMTP_USER!,
            pass: env.SMTP_PASSWORD!,
            from: env.SMTP_FROM!,
          }
        : null,
    imap:
      !demo && imapSet
        ? {
            host: env.IMAP_HOST!,
            port: z.coerce
              .number()
              .int()
              .min(1)
              .max(65535)
              .parse(env.IMAP_PORT || 993),
            user: env.IMAP_USER!,
            pass: env.IMAP_PASSWORD!,
            mailbox: env.IMAP_MAILBOX || "INBOX",
          }
        : null,
  };
}
