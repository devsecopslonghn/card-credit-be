import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { emptyLedger, type LedgerRecord, type Greeting } from '../shared/domain.js';
import { validateLedger } from './validation.js';

const sevenDays = 7 * 24 * 60 * 60;
const equal = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export function createApp(path: string, options: { accessKey?: string; secureCookie?: boolean } = {}) {
  const key = options.accessKey;
  const enabled = typeof key === 'string' && key.length >= 32;
  const secureCookie = options.secureCookie !== false;
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY); CREATE TABLE IF NOT EXISTS owner_ledger (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL); INSERT OR IGNORE INTO schema_migrations VALUES (1)');
  db.prepare('INSERT OR IGNORE INTO owner_ledger VALUES (1, 0, ?)').run(JSON.stringify(emptyLedger()));
  const app = Fastify({ bodyLimit: 8 * 1024 * 1024 });
  app.addHook('onClose', async () => db.close());
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); reply.header('X-Content-Type-Options', 'nosniff'); });
  const signature = (value: string) => createHmac('sha256', key ?? '').update(value).digest('base64url');
  const sessionValid = (cookie: string | undefined) => {
    const token = cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('cc_session='))?.slice(11);
    if (!token) return false;
    const [expiry, nonce, sig, ...extra] = token.split('.');
    return extra.length === 0 && /^[0-9]+$/.test(expiry ?? '') && Number(expiry) > Date.now() && !!nonce && !!sig && equal(signature(expiry + '.' + nonce), sig);
  };
  app.get('/api/health', async () => {
    db.prepare('SELECT version FROM schema_migrations LIMIT 1').get();
    return { ok: true };
  });
  app.get('/api/hello', async (): Promise<Greeting> => ({ message: 'Card Credit' }));
  let attempts = 0, windowStart = Date.now();
  app.post('/api/session', async (req, reply) => {
    if (!enabled) return reply.code(503).send({ error: 'Owner access is not configured' });
    if (Date.now() - windowStart > 60_000) { attempts = 0; windowStart = Date.now(); }
    if (++attempts > 10) return reply.code(429).send({ error: 'Too many attempts. Try again in a minute.' });
    const body = req.body as { token?: unknown } | null;
    if (typeof body?.token !== 'string' || !equal(body.token, key!)) return reply.code(401).send({ error: 'Invalid access key' });
    attempts = 0;
    const value = String(Date.now() + sevenDays * 1000) + '.' + randomBytes(16).toString('base64url');
    reply.header('Set-Cookie', 'cc_session=' + value + '.' + signature(value) + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=' + sevenDays + (secureCookie ? '; Secure' : ''));
    return { ok: true };
  });
  app.delete('/api/session', async (_req, reply) => {
    reply.header('Set-Cookie', 'cc_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0' + (secureCookie ? '; Secure' : ''));
    return { ok: true };
  });
  app.register(async (privateApi) => {
    privateApi.addHook('onRequest', async (req, reply) => {
      if (!enabled) return reply.code(503).send({ error: 'Owner access is not configured' });
      const auth = req.headers.authorization;
      if (!(auth?.startsWith('Bearer ') && equal(auth.slice(7), key!)) && !sessionValid(req.headers.cookie)) return reply.code(401).send({ error: 'Sign in required' });
    });
    const getLedger = (): LedgerRecord => {
      const row = db.prepare('SELECT revision, payload FROM owner_ledger WHERE id=1').get() as { revision: number; payload: string };
      return { revision: row.revision, ledger: JSON.parse(row.payload) };
    };
    privateApi.get('/api/ledger', async () => getLedger());
    privateApi.put('/api/ledger', async (req, reply) => {
      if (!req.headers['content-type']?.startsWith('application/json')) return reply.code(415).send({ error: 'JSON required' });
      const body = req.body as { revision?: unknown; ledger?: unknown } | null;
      if (typeof body?.revision !== 'number' || !Number.isSafeInteger(body.revision) || body.revision < 0) return reply.code(400).send({ error: 'Invalid revision' });
      let ledger;
      try { ledger = validateLedger(body.ledger); }
      catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid data' }); }
      const result = db.prepare('UPDATE owner_ledger SET revision=revision+1, payload=? WHERE id=1 AND revision=?').run(JSON.stringify(ledger), body.revision);
      if (Number(result.changes) !== 1) return reply.code(409).send({ error: 'Data changed. Reload before saving.' });
      return getLedger();
    });
  });
  return app;
}
