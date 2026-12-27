import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import type { Greeting } from '../shared/domain.js';

export function createApp(path: string) {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  const app = Fastify();
  app.addHook('onClose', async () => db.close());
  app.get('/api/health', async () => {
    db.prepare('SELECT version FROM schema_migrations LIMIT 1').get();
    return { ok: true };
  });
  app.get('/api/hello', async (): Promise<Greeting> => ({ message: 'Hello World' }));
  return app;
}
