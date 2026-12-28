import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { mcpConfigFromEnv } from './mcp-auth.js';
import { createApp } from './app.js';

const path = process.env.DATABASE_PATH || './data/starter.sqlite';
mkdirSync(dirname(path), { recursive: true });
const mcp = mcpConfigFromEnv(process.env);
if (!mcp) throw new Error('Keycloak identity configuration required');
const app = createApp(path, { mcp, webIdentity: mcp, accessKey: process.env.CARD_CREDIT_ACCESS_KEY });
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => void app.close());
}
await app.listen({ host: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT || 4310) });
