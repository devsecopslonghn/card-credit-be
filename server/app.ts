import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { ledgerStore, safeLabels } from './ledger-store.js';
import { registerMcp } from './mcp.js';
import type { McpConfig } from './mcp-auth.js';
import { registerOwnerAuth } from './auth.js';
import { glanceAccess, registerGlanceReader } from './glance.js';
import { emptyLedger, type LedgerRecord, type Greeting } from '../shared/domain.js';
import { validateRecord } from '../shared/validation.js';

export function createApp(path: string, options: { webIdentity?: McpConfig; accessKey?: string; secureCookie?: boolean; mcp?: McpConfig } = {}) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY); CREATE TABLE IF NOT EXISTS owner_ledger (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL); INSERT OR IGNORE INTO schema_migrations VALUES (1)');
  db.prepare('INSERT OR IGNORE INTO owner_ledger VALUES (1, 0, ?)').run(JSON.stringify(emptyLedger()));
  const app = Fastify({ bodyLimit: 8 * 1024 * 1024 });
  app.addHook('onClose', async () => db.close());
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); reply.header('X-Content-Type-Options', 'nosniff'); });
  const requireOwner = registerOwnerAuth(app, db, options);
  const glance = glanceAccess(db, options.accessKey ?? '');
  if (options.mcp) registerMcp(app, db, options.mcp, glance);
  registerGlanceReader(app, db, glance);
  app.get('/api/health', async () => {
    db.prepare('SELECT version FROM schema_migrations LIMIT 1').get();
    return { ok: true };
  });
  app.get('/api/hello', async (): Promise<Greeting> => ({ message: 'Card Credit' }));
  app.register(async (privateApi) => {
    privateApi.addHook('onRequest', requireOwner);
    const store = ledgerStore(db);
    privateApi.get('/api/glance-access', async () => glance.status());
    privateApi.post('/api/glance-access', async (req, reply) => {
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply.code(415).send({ error: 'JSON required' });
      return glance.rotate();
    });
    privateApi.delete('/api/glance-access', async () => glance.revoke());
    privateApi.get('/api/ledger', async () => store.read());
    privateApi.put('/api/ledger', async (req, reply) => {
      if (!req.headers['content-type']?.startsWith('application/json')) return reply.code(415).send({ error: 'JSON required' });
      let record: LedgerRecord;
      try { record = validateRecord(req.body); }
      catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid data' }); }
      if (!safeLabels(record.ledger, () => store.read().ledger)) return reply.code(400).send({ error: 'Sensitive card information' });
      const result = store.save(record);
      if (!result) return reply.code(409).send({ error: 'Data changed. Reload before saving.' });
      return result;
    });
  });
  return app;
}
