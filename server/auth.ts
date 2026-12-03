import {
  scryptSync,
  timingSafeEqual,
  randomBytes,
  createHash,
} from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "./config.js";
import { Store, DomainError } from "./store.js";

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function verifyPassword(password: string, encoded: string) {
  const [kind, salt, expected] = encoded.split(":");
  if (kind !== "scrypt" || !salt || !expected) return false;
  const actual = scryptSync(password, salt, 64),
    hash = Buffer.from(expected, "hex");
  return hash.length === actual.length && timingSafeEqual(actual, hash);
}
const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function registerAuth(
  app: FastifyInstance,
  store: Store,
  config: Config,
) {
  app.addHook("onRequest", async (req, reply) => {
    const route = req.routeOptions.url;
    const decodedPath = decodeURIComponent(req.url.split("?")[0]);
    if (decodedPath.startsWith("/api/") && !route?.startsWith("/api/")) {
      throw new DomainError(404, "Không tìm thấy API");
    }
    if (!route?.startsWith("/api/")) return;
    reply.header("cache-control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin !== config.origin
    )
      throw new DomainError(
        403,
        "Nguồn yêu cầu không hợp lệ. Hãy mở ứng dụng bằng APP_ORIGIN.",
      );
    if (
      route === "/api/health" ||
      route === "/api/session" ||
      route === "/api/login"
    )
      return;
    const session = req.cookies.session;
    const row =
      session &&
      store.db
        .prepare("SELECT 1 FROM sessions WHERE hash=? AND expiresAt>?")
        .get(tokenHash(session), Date.now());
    if (!row && !config.demo && !config.publicAccess)
      throw new DomainError(401, "Bạn cần đăng nhập");
  });
  const hasSession = (token?: string) =>
    config.demo ||
    config.publicAccess ||
    !!(
      token &&
      store.db
        .prepare("SELECT 1 FROM sessions WHERE hash=? AND expiresAt>?")
        .get(tokenHash(token), Date.now())
    );
  app.get("/api/session", async (req) => ({
    authenticated: hasSession(req.cookies.session),
    demo: config.demo,
    ...(config.publicAccess ? { publicAccess: true } : {}),
  }));
  app.post(
    "/api/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { password } = z
        .object({ password: z.string().min(1).max(256) })
        .parse(req.body);
      if (!verifyPassword(password, config.passwordHash))
        throw new DomainError(401, "Mật khẩu chưa đúng");
      const token = randomBytes(32).toString("hex"),
        maxAge = 7 * 24 * 60 * 60;
      store.db
        .prepare("DELETE FROM sessions WHERE expiresAt<?")
        .run(Date.now());
      store.db
        .prepare("INSERT INTO sessions VALUES(?,?)")
        .run(tokenHash(token), Date.now() + maxAge * 1000);
      reply.setCookie("session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: config.origin.startsWith("https:"),
        path: "/",
        maxAge,
      });
      return { authenticated: true };
    },
  );
  app.post("/api/logout", async (req, reply) => {
    if (req.cookies.session)
      store.db
        .prepare("DELETE FROM sessions WHERE hash=?")
        .run(tokenHash(req.cookies.session));
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });
}
