import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { registerOwnerAuth } from './auth.js';
import { emptyLedger, type LedgerRecord, type Greeting } from '../shared/domain.js';
import { validateRecord } from '../shared/validation.js';

export function createApp(path: string, options: { accessKey?: string; secureCookie?: boolean } = {}) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY); CREATE TABLE IF NOT EXISTS owner_ledger (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL); INSERT OR IGNORE INTO schema_migrations VALUES (1)');
  db.prepare('INSERT OR IGNORE INTO owner_ledger VALUES (1, 0, ?)').run(JSON.stringify(emptyLedger()));
  const app = Fastify({ bodyLimit: 8 * 1024 * 1024 });
  app.addHook('onClose', async () => db.close());
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); reply.header('X-Content-Type-Options', 'nosniff'); });
  const requireOwner = registerOwnerAuth(app, db, options);
  app.get('/api/health', async () => {
    db.prepare('SELECT version FROM schema_migrations LIMIT 1').get();
    return { ok: true };
  });
  app.get('/api/hello', async (): Promise<Greeting> => ({ message: 'Card Credit' }));
  app.register(async (privateApi) => {
    privateApi.addHook('onRequest', requireOwner);
    const getLedger = (): LedgerRecord => {
      const row = db.prepare('SELECT revision, payload FROM owner_ledger WHERE id=1').get() as { revision: number; payload: string };
      return { revision: row.revision, ledger: JSON.parse(row.payload) };
    };
    privateApi.get('/api/ledger', async () => getLedger());
    privateApi.put('/api/ledger', async (req, reply) => {
      if (!req.headers['content-type']?.startsWith('application/json')) return reply.code(415).send({ error: 'JSON required' });
      let record: LedgerRecord;
      try { record = validateRecord(req.body); }
      catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid data' }); }
      const result = db.prepare('UPDATE owner_ledger SET revision=revision+1, payload=? WHERE id=1 AND revision=? RETURNING revision').get(JSON.stringify(record.ledger), record.revision);
      if (!result) return reply.code(409).send({ error: 'Data changed. Reload before saving.' });
      return { revision: result.revision, ledger: record.ledger };
    });
  });
  return app;
}
