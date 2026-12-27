import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Ledger, LedgerRecord } from '../shared/domain.js';
import { sensitiveText, validateLedger } from '../shared/validation.js';

export function ledgerStore(db: DatabaseSync) {
  const select = db.prepare('SELECT revision, payload FROM owner_ledger WHERE id=1');
  const update = db.prepare('UPDATE owner_ledger SET revision=revision+1, payload=? WHERE id=1 AND revision=? RETURNING revision');
  return {
    read(): LedgerRecord {
      const row = select.get() as { revision: number; payload: string };
      return { revision: row.revision, ledger: JSON.parse(row.payload) };
    },
    // Both clients compete for the same revision. Only callers with validated
    // records can reach this operation.
    save({ revision, ledger }: LedgerRecord) {
      const result = update.get(JSON.stringify(ledger), revision);
      return result && { revision: Number(result.revision), ledger };
    }
  };
}

// Preserve older, unchanged free-text fields without allowing new sensitive
// labels via web edits or imports. No such legacy label is projected to MCP.
export function safeLabels(next: Ledger, previous: () => Ledger) {
  const cards = next.cards.filter(c => sensitiveText(c.name));
  const entries = next.entries.filter(e => sensitiveText(e.note));
  if (!cards.length && !entries.length) return true;
  const old = previous();
  const names = new Map(old.cards.map(c => [c.id, c.name]));
  const notes = new Map(old.entries.map(e => [e.id, e.note]));
  return cards.every(c => c.name === names.get(c.id)) && entries.every(e => e.note === notes.get(e.id));
}

export class ToolError extends Error {}
const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function integrationStore(db: DatabaseSync, owner: [string, string]) {
  const store = ledgerStore(db);
  // Receipts are deliberately separate from user-restorable JSON. Keep no
  // token, profile, amount, note or raw request in the deduplication table.
  db.exec(`CREATE TABLE IF NOT EXISTS mcp_receipts (
    operation TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, revision INTEGER NOT NULL, result_id TEXT NOT NULL
  )`);
  const find = db.prepare('SELECT fingerprint, revision, result_id FROM mcp_receipts WHERE operation=?');
  const insert = db.prepare('INSERT INTO mcp_receipts(operation, fingerprint, revision, result_id) VALUES (?, ?, ?, ?)');
  return {
    read() {
      const record = store.read();
      for (const card of record.ledger.cards) if (sensitiveText(card.name)) card.name = '[redacted]';
      for (const entry of record.ledger.entries) if (sensitiveText(entry.note)) entry.note = '[redacted]';
      return record;
    },
    mutate(tool: string, args: object, guard: { expectedRevision: number; idempotencyKey: string },
      apply: (ledger: Ledger) => string) {
      const operation = hash([owner, guard.idempotencyKey]);
      const fingerprint = hash([tool, args]);
      db.exec('BEGIN IMMEDIATE');
      try {
        const found = find.get(operation);
        if (found && found.fingerprint !== fingerprint) {
          throw new ToolError('Idempotency key already used with different arguments. Check the previous operation.');
        }
        const current = store.read();
        if (found) {
          db.exec('COMMIT');
          return { duplicate: true, revision: current.revision, recordedRevision: Number(found.revision), resultId: String(found.result_id) };
        }
        if (current.revision !== guard.expectedRevision) {
          throw new ToolError('Stale revision. Read the latest ledger and reconcile the requested change before submitting again.');
        }
        const resultId = apply(current.ledger);
        let ledger: Ledger;
        try { ledger = validateLedger(current.ledger); }
        catch (err) { throw new ToolError(err instanceof Error ? err.message : 'Invalid transaction'); }
        // Keep the new state restorable through the existing owner API.
        if (Buffer.byteLength(JSON.stringify({ revision: current.revision + 1, ledger })) > 8 * 1024 * 1024) {
          throw new ToolError('Ledger is too large. Ask the owner to review it in the application.');
        }
        const saved = store.save({ revision: current.revision, ledger });
        if (!saved) throw new ToolError('Stale revision. Read the latest ledger first.');
        insert.run(operation, fingerprint, saved.revision, resultId);
        db.exec('COMMIT');
        return { duplicate: false, revision: saved.revision, recordedRevision: saved.revision, resultId };
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw err;
      }
    }
  };
}
export type IntegrationStore = ReturnType<typeof integrationStore>;
