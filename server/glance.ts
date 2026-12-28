import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { paymentSchedule, rewardProgress } from '../shared/tracking.js';
import { projectRewardCycle } from '../shared/rewards.js';
import { summarize, todayVN } from '../shared/domain.js';
import type { GlanceOverview } from '../shared/glance.js';
import { sensitiveText } from '../shared/validation.js';
import { ledgerStore } from './ledger-store.js';

export class GlanceError extends Error {}

const pattern = /^ccg_[A-Za-z0-9_-]{43}$/;

export function glanceAccess(db: DatabaseSync, ownerKey: string) {
  // One capability, independently revocable. It is not in owner JSON backups.
  // Bind its digest to the owner key so owner-key rotation invalidates old links.
  db.exec('CREATE TABLE IF NOT EXISTS glance_access (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, created_at TEXT NOT NULL)');
  // Separate monotonic generation survives revocation. Adopt any existing
  // link without changing its digest, including a pre-upgrade website link.
  db.exec('CREATE TABLE IF NOT EXISTS glance_generation (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL); INSERT OR IGNORE INTO glance_generation SELECT 1, CASE WHEN EXISTS(SELECT 1 FROM glance_access WHERE id=1) THEN 1 ELSE 0 END');
  const generation = db.prepare('SELECT generation FROM glance_generation WHERE id=1');
  const bump = db.prepare('UPDATE glance_generation SET generation=generation+1 WHERE id=1');
  const enabled = /^[!-~]{32,1024}$/.test(ownerKey);
  const digest = (token: string) => createHmac('sha256', ownerKey).update('card-credit-glance-v1\0' + token).digest();
  const get = db.prepare('SELECT digest, created_at FROM glance_access WHERE id=1');
  const save = db.prepare('INSERT INTO glance_access VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest, created_at=excluded.created_at');
  const remove = db.prepare('DELETE FROM glance_access WHERE id=1');
  function status() {
    const row = get.get();
    return { enabled, active: Boolean(row), createdAt: row ? String(row.created_at) : null,
      generation: Number(generation.get()?.generation) };
  }
  // Atomic guard applies to both web and MCP changes. For a lost issue reply,
  // a retry at the old generation fails instead of silently replacing a link.
  function mutate<T>(expected: number | undefined, action: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (expected !== undefined && status().generation !== expected) {
        throw new GlanceError('Dashboard link state changed. Read status; do not retry a rotation automatically.');
      }
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    status,
    rotate(expectedGeneration?: number, replaceExisting = true) {
      return mutate(expectedGeneration, () => {
        if (!enabled) throw new GlanceError('Private dashboard access is not configured.');
        if (status().active && !replaceExisting) throw new GlanceError('A link already exists. Confirm replacement with the owner first.');
        const token = 'ccg_' + randomBytes(32).toString('base64url');
        save.run(digest(token).toString('hex'), new Date().toISOString());
        bump.run();
        return { ...status(), token };
      });
    },
    revoke(expectedGeneration?: number) {
      return mutate(expectedGeneration, () => {
        if (remove.run().changes) bump.run();
        return status();
      });
    },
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
      const active = ledger.rewards?.cycles.filter(c=>c.start<=asOf&&c.end>=asOf).map(c=>projectRewardCycle(ledger,c))??[];
      const direct=active.filter(c=>c.unit==='vnd'&&c.complete);
      const rewardSummary={trackedCards:active.length,completeCards:active.filter(c=>c.complete).length,directCompleteCards:direct.length,
        cashbackEstimate:direct.length?direct.reduce((sum,c)=>sum+(c.estimatedEarned??0),0):null,pointsCards:active.filter(c=>c.unit!=='vnd').length};
      return {
        asOf, openingDate: ledger.openingDate, cash: s.cash, freeCash: s.freeCash, netLedgerAssets: s.netLedgerAssets, outstandingSelfFunding:s.outstandingSelfFunding,selfFundingSurplus:s.selfFundingSurplus,creditProfit:s.creditProfit,
        afterReceivables: s.afterReceivables, knownDebt: s.knownDebt, missingDebt: s.missingDebt,
        estimatedDebt: s.estimatedDebt, outstandingReceivables: s.outstandingReceivables,
        rewardSummary, cardCount: s.cards.length, personalSpend: s.monthly.personalSpend,
        monthlyPersonalBudget: ledger.monthlyPersonalBudget, netCashback: s.monthly.netCashback,
        cards: s.cards.map(({ card, outstanding }) => ({
          name: sensitiveText(card.name) ? 'Thẻ tín dụng' : card.name,
          outstanding, debtBasis: card.debtBasis,
          dueDate: card.dueDate, dueAmount: card.dueAmount, dueAsOf: card.dueAsOf,
          schedule:paymentSchedule(card,asOf),rewardProgress:rewardProgress(ledger,card,asOf)
        }))
      };
    });
  });
}
