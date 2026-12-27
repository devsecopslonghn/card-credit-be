import type { Tool, CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { GlanceError, type glanceAccess } from './glance.js';

export function glanceCatalog(access: ReturnType<typeof glanceAccess>, resource: string, offline = false) {
  const scopes = ['ledger:read', 'glance:manage'];
  if (offline) scopes.push('offline_access');
  const schemes = [{ type: 'oauth2', scopes }];
  const guard = z.object({ expectedGeneration: z.int().nonnegative().describe('Generation returned by get_glance_link_status. If stale, check before proceeding.') });
  function tool<S extends z.ZodObject>(name: string, description: string, schema: S, write: boolean,
    run: (args: z.output<S>) => Record<string, unknown>) {
    const descriptor: Tool = {
      name, description, inputSchema: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }) as Tool['inputSchema'],
      annotations: { readOnlyHint: !write, destructiveHint: write, idempotentHint: !write, openWorldHint: false }
    };
    return { name, descriptor: { ...descriptor, securitySchemes: schemes, _meta: { securitySchemes: schemes } }, write, invoke(raw: unknown, allowed: boolean): CallToolResult {
      const fail = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });
      if (!allowed) return fail('Requires glance:manage.');
      const args = schema.safeParse(raw);
      if (!args.success) return fail('Invalid dashboard link arguments.');
      try {
        const data = run(args.data);
        return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
      } catch (error) {
        return fail(error instanceof GlanceError ? error.message : 'Dashboard link unavailable; read status before any retry.');
      }
    } };
  }
  const issue = tool('issue_glance_link',
    'Issue one private, read-only dashboard link, after explicit owner confirmation. Only this result reveals the new link once. Anyone holding it can see summarized finances. Never share it outside the owner’s private chat. An existing link is invalidated only when replaceExisting=true and the owner has explicitly confirmed replacement. After a lost response read status; do not automatically rotate.',
    z.strictObject({ ...guard.shape, replaceExisting: z.boolean().default(false) }), true,
    args => {
      const { token, ...status } = access.rotate(args.expectedGeneration, args.replaceExisting);
      const url = new URL('/glance', resource);
      url.hash = token;
      return { ...status, link: url.href };
    });
  const status = tool('get_glance_link_status',
    'Read dashboard link status and generation. Does not reveal the private link or its secret.',
    z.strictObject({}), false, () => access.status());
  const revoke = tool('revoke_glance_link',
    'Revoke the currently active private dashboard link after explicit owner confirmation. Leaves ledger and owner/MCP credentials unchanged. Read status before and after.',
    z.strictObject(guard.shape), true, args => access.revoke(args.expectedGeneration));
  return new Map([status, issue, revoke].map(item => [item.name, item]));
}
