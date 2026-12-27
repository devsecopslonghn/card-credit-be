import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { summarize, todayVN } from '../shared/domain.js';
import type { GlanceOverview } from '../shared/glance.js';
import { sensitiveText } from '../shared/validation.js';
import { ledgerStore } from './ledger-store.js';

const pattern = /^ccg_[A-Za-z0-9_-]{43}$/;

export function glanceAccess(db: DatabaseSync, ownerKey: string) {
  // One capability, independently revocable. It is not in owner JSON backups.
  // Bind its digest to the owner key so owner-key rotation invalidates old links.
  db.exec('CREATE TABLE IF NOT EXISTS glance_access (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, created_at TEXT NOT NULL)');
  const enabled = /^[!-~]{32,1024}$/.test(ownerKey);
  const digest = (token: string) => createHmac('sha256', ownerKey).update('card-credit-glance-v1\0' + token).digest();
  const get = db.prepare('SELECT digest, created_at FROM glance_access WHERE id=1');
  const save = db.prepare('INSERT INTO glance_access VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest, created_at=excluded.created_at');
  const remove = db.prepare('DELETE FROM glance_access WHERE id=1');
  return {
    status() {
      const row = get.get();
      return { active: Boolean(row), createdAt: row ? String(row.created_at) : null };
    },
    rotate() {
      const token = 'ccg_' + randomBytes(32).toString('base64url');
      save.run(digest(token).toString('hex'), new Date().toISOString());
      return { token };
    },
    revoke() { remove.run(); return { active: false, createdAt: null }; },
    accepts(header: string | undefined) {
      if (!enabled || typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
      const token = header.slice(7);
      if (!pattern.test(token)) return false;
      const row = get.get();
      if (!row || typeof row.digest !== 'string' || !/^[a-f0-9]{64}$/.test(row.digest)) return false;
      return timingSafeEqual(digest(token), Buffer.from(row.digest, 'hex'));
    }
  };
}

export function registerGlanceReader(app: FastifyInstance, db: DatabaseSync, access: ReturnType<typeof glanceAccess>) {
  const store = ledgerStore(db);
  app.register(async (reader) => {
    await reader.register(rateLimit, { global: false, hook: 'onRequest', skipOnError: false });
    reader.get('/api/glance', {
      config: { rateLimit: { max: 120, timeWindow: 60_000, keyGenerator: () => 'card-credit-glance' } }
    }, async (req, reply): Promise<GlanceOverview | void> => {
      reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
      reply.header('Referrer-Policy', 'no-referrer');
      if (req.url.includes('?') || !access.accepts(req.headers.authorization)) {
        reply.code(401).send({ error: 'Private dashboard link required' });
        return;
      }
      const { ledger } = store.read();
      const asOf = todayVN();
      const s = summarize(ledger, asOf.slice(0, 7));
      return {
        asOf, openingDate: ledger.openingDate, cash: s.cash, freeCash: s.freeCash,
        afterReceivables: s.afterReceivables, knownDebt: s.knownDebt, missingDebt: s.missingDebt,
        estimatedDebt: s.estimatedDebt, outstandingReceivables: s.outstandingReceivables,
        cardCount: s.cards.length, personalSpend: s.monthly.personalSpend,
        monthlyPersonalBudget: ledger.monthlyPersonalBudget, netCashback: s.monthly.netCashback,
        cards: s.cards.map(({ card, outstanding }) => ({
          name: sensitiveText(card.name) ? 'Thẻ tín dụng' : card.name,
          outstanding, debtBasis: card.debtBasis,
          dueDate: card.dueDate, dueAmount: card.dueAmount, dueAsOf: card.dueAsOf
        }))
      };
    });
  });
}
