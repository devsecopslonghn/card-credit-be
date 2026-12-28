import { registerLogin } from './oidc.js';
import type { McpConfig } from './mcp-auth.js';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const sevenDays = 7 * 24 * 60 * 60;
const digest = (value: string) => createHash('sha256').update(value).digest();

export function registerOwnerAuth(app: FastifyInstance, db: DatabaseSync, options: {
  webIdentity?: McpConfig; accessKey?: string; secureCookie?: boolean;
}) {
  const secure = options.secureCookie !== false;
  const key = options.accessKey ?? '';
  const identity = options.webIdentity;
  const lifetime = identity ? 8 * 3600 : sevenDays;
  const enabled = /^[!-~]{32,1024}$/.test(key);
  const unconfigured = (reply: FastifyReply) => reply.code(503).send({ error: 'Owner access is not configured' });
  const forbidden = (reply: FastifyReply) => reply.code(403).send({ error: 'Same-origin request required' });

  // Both reverse proxies preserve Host. TLS terminates upstream in production.
  // Never accept a client-supplied forwarding header as proof of origin.
  function sameOrigin(req: FastifyRequest, required: boolean) {
    const { origin, host, 'sec-fetch-site': site } = req.headers;
    if (site !== undefined && site !== 'same-origin') return false;
    if (origin === undefined) return !required;
    return !!host && origin === (secure ? 'https://' : 'http://') + host.toLowerCase();
  }

  // A single owner behind a proxy has one shared rolling budget for both ways
  // of presenting the key. Existing sessions never consume that budget.
  let failures: number[] = [];
  function checkKey(candidate: unknown, reply: FastifyReply) {
    const now = Date.now();
    failures = failures.filter(at => at + 60_000 > now);
    if (failures.length >= 10) {
      reply.header('Retry-After', Math.ceil((failures[0] + 60_000 - now) / 1000))
        .code(429).send({ error: 'Too many attempts. Try again in a minute.' });
      return false;
    }
    if (typeof candidate === 'string' && timingSafeEqual(digest(candidate), digest(key))) return true;
    failures.push(now);
    reply.code(401).send({ error: 'Invalid access key' });
    return false;
  }

  // Opaque tokens are revocable and survive restarts. Only keyed digests are
  // persisted, so changing the owner key also invalidates existing sessions.
  db.exec('CREATE TABLE IF NOT EXISTS owner_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
  const active = db.prepare('SELECT 1 FROM owner_sessions WHERE token_hash = ? AND expires_at > ?');
  const revoke = db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?');
  const insert = db.prepare('INSERT INTO owner_sessions (token_hash, expires_at) VALUES (?, ?)');
  const prune = db.prepare(`DELETE FROM owner_sessions WHERE expires_at <= ?
    OR rowid NOT IN (SELECT rowid FROM owner_sessions ORDER BY rowid DESC LIMIT 32)`);
  const sessionHash = (token: string) => createHmac('sha256', key).update(identity ? 'oidc:' + identity.ownerSubject + ':' + token : token).digest('base64url');
  const cookie = (token: string, seconds: number) =>
    'cc_session=' + token + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=' + seconds + (secure ? '; Secure' : '');
  function currentSession(req: FastifyRequest) {
    const token = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('cc_session='))?.slice(11);
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? sessionHash(token) : null;
  }

  function establish(req: FastifyRequest) {
    const token = randomBytes(32).toString('base64url');
    const previous = currentSession(req);
    if (previous) revoke.run(previous);
    insert.run(sessionHash(token), Date.now() + lifetime * 1000);
    prune.run(Date.now());
    return cookie(token, lifetime);
  }

  if (identity) {
    if (!enabled) throw new Error('Missing internal session key');
    registerLogin(app, identity, establish);
  } else app.post('/api/session', { bodyLimit: 8192 }, async (req, reply) => {
    if (!enabled) return unconfigured(reply);
    if (!sameOrigin(req, false)) return forbidden(reply);
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply.code(415).send({ error: 'JSON required' });
    }
    if (!checkKey((req.body as { token?: unknown } | null)?.token, reply)) return reply;
    reply.header('Set-Cookie', establish(req));
    return { ok: true };
  });

  app.delete('/api/session', async (req, reply) => {
    if (!sameOrigin(req, true)) return forbidden(reply);
    const session = currentSession(req);
    if (enabled && session) revoke.run(session);
    reply.header('Set-Cookie', cookie('', 0));
    return { ok: true };
  });

  return async function requireOwner(req: FastifyRequest, reply: FastifyReply) {
    if (!enabled) return unconfigured(reply);
    const auth = req.headers.authorization;
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (!sameOrigin(req, mutating && !auth && !!req.headers.cookie)) return forbidden(reply);
    if (auth !== undefined) {
      if (identity) return reply.code(401).send({ error: 'Use Keycloak' });
      if (!checkKey(auth.startsWith('Bearer ') ? auth.slice(7) : null, reply)) return reply;
      return;
    }
    const session = currentSession(req);
    if (!session || !active.get(session, Date.now())) return reply.code(401).send({ error: 'Sign in required' });
  };
}
