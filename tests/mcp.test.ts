import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../server/app.js';
import { createProvider } from './mcp-fixture.js';
import { type LedgerRecord, type Ledger, todayVN } from '../shared/domain.js';

const synthetic = 'synthetic-browser-api-test-access-only';
const owner = { authorization: 'Bearer ' + synthetic, 'content-type': 'application/json' };
const ledger: Ledger = {
  openingDate: '2024-01-01', openingCash: 40000, monthlyPersonalBudget: 2500, entries: [],
  cards: [{ id: 'sample', name: 'Thẻ mẫu', openingDebt: 5000, debtBasis: 'outstanding',
    statementDay: null, dueDate: null, dueAmount: null, dueAsOf: null }]
};
const metadata = '/.well-known/oauth-protected-resource';
const read = 'ledger:read', write = 'ledger:read ledger:write';
const call = (name: string, args: object = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

async function fixture(t: TestContext, requestOfflineAccess = false) {
  const provider = await createProvider();
  const dir = mkdtempSync(join(tmpdir(), 'mcp-synthetic-'));
  const path = join(dir, 'test.sqlite');
  // Start from a populated web ledger without any MCP tables or profile fields.
  let app = createApp(path, { accessKey: synthetic });
  assert.equal((await app.inject(metadata)).statusCode, 404);
  assert.equal((await app.inject('/mcp')).statusCode, 404);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/ledger', headers: owner, payload: { revision: 0, ledger } })).statusCode, 200);
  const clients: Client[] = [];
  t.after(async () => {
    await Promise.all(clients.map(c => c.close()));
    await app.close();
    await provider.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let base = '';
  async function restart() {
    await app.close();
    app = createApp(path, { accessKey: synthetic, mcp: { ...provider.config, requestOfflineAccess } });
    base = await app.listen({ host: '127.0.0.1', port: 0 });
  }
  await restart();
  async function connect(scope: string) {
    const client = new Client({ name: 'synthetic-client', version: '1.0.0' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + await provider.token(scope) } }
    }));
    assert.equal(client.getServerVersion()?.name, 'card-credit');
    return client;
  }
  async function record(): Promise<LedgerRecord> {
    const response = await fetch(base + '/api/ledger', { headers: owner });
    assert.equal(response.status, 200);
    return await response.json() as LedgerRecord;
  }
  async function post(body: unknown, token = '', extra: Record<string,string> = {}) {
    return fetch(base + '/mcp', {
      method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}), ...extra }, body: JSON.stringify(body)
    });
  }
  return { provider, connect, record, post, restart, get base() { return base; } };
}

async function run(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  assert.ok(!res.isError, JSON.stringify(res.content));
  assert.ok(res.structuredContent);
  return res.structuredContent as Record<string, unknown>;
}

test('MCP discovery, OAuth isolation, read-only SDK tools and scope challenge over real HTTP', async t => {
  const { base, connect, provider, post, record } = await fixture(t);
  const auth = await provider.token(read);
  for (const suffix of ['', '/mcp']) {
    const res = await fetch(base + metadata + suffix);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { resource: provider.config.resource, authorization_servers: [provider.config.issuer],
      bearer_methods_supported: ['header'], scopes_supported: [read] });
  }
  const session = await fetch(base + '/api/session', { method: 'POST', headers: owner, body: JSON.stringify({ token: synthetic }) });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  for (const token of ['', synthetic, await provider.token(write, { sub: 'someone-else' }),
    await provider.token(write, { aud: 'https://unrelated.example/mcp' }), await provider.token(write, { exp: 1 })]) {
    const response = await post(call('list_cards'), token, { cookie });
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate')!, /oauth-protected-resource\/mcp/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.text(), /Thẻ mẫu|40000|synthetic-owner/);
  }
  assert.equal((await fetch(base + '/api/ledger', { headers: { authorization: 'Bearer ' + auth } })).status, 401);
  assert.equal((await post(call('list_cards'), auth, { origin: 'https://foreign.example' })).status, 403);
  assert.equal((await post([call('list_cards')], auth)).status, 400);
  assert.equal((await post({ ...call('record_card_payment'), id: undefined }, auth)).status, 400);
  assert.equal((await fetch(base + '/mcp', { headers: { authorization: 'Bearer ' + auth } })).status, 405);
  const client = await connect(read);
  const catalog = (await client.listTools()).tools;
  assert.equal(catalog.length, 31);
  assert.equal(catalog.filter(x => x.annotations?.readOnlyHint).length, 11);
  for (const tool of catalog.filter(x => !x.name.includes('_glance_link'))) {
    const writable = !tool.annotations?.readOnlyHint;
    assert.equal(tool.annotations?.openWorldHint, false);
    assert.equal(tool.annotations?.idempotentHint, true);
    assert.equal(tool.annotations?.destructiveHint, tool.name.startsWith('update_'));
    assert.deepEqual(tool._meta?.securitySchemes, [{ type: 'oauth2', scopes: writable ? [read, 'ledger:write'] : [read] }]);
    assert.equal(tool.inputSchema.additionalProperties, false);
    if (!writable) continue;
    assert.ok(tool.inputSchema.required?.includes('expectedRevision'));
    assert.ok(tool.inputSchema.required?.includes('idempotencyKey'));
    const denied = await post(call(tool.name), auth);
    assert.equal(denied.status, 403);
    const challenge = denied.headers.get('www-authenticate')!;
    assert.match(challenge, /insufficient_scope.*ledger:write.*error_description/);
    assert.deepEqual((await denied.json()).result._meta['mcp/www_authenticate'], [challenge]);
  }
  assert.ok(!catalog.some(t => /delete|reset|replace|restore|export|admin|session/.test(t.name)));
  const overview = await run(client, 'get_overview');
  assert.equal(overview.freeCash, 35000);
  assert.ok(!('entries' in overview));
  assert.deepEqual(await record(), { revision: 1, ledger });
});

test('SDK writes preserve money semantics and deduplicate across concurrent requests and restarts', async t => {
  const { connect, record, restart, base } = await fixture(t);
  let client = await connect(write);
  const args = { cardId: 'sample', amount: 10000, commission: 1000, note: 'Vé tàu', expectedRevision: 1, idempotencyKey: 'purchase-01' };
  const results = await Promise.all([run(client, 'record_purchase_for_other', args), run(client, 'record_purchase_for_other', args)]);
  assert.equal(results.filter(r => r.duplicate).length, 1);
  const purchaseId = results[0].resultId;
  assert.equal(purchaseId, results[1].resultId);
  assert.equal((await record()).ledger.entries.length, 1);
  const conflict = await client.callTool({ name: 'record_purchase_for_other', arguments: { ...args, amount: 5000 } });
  assert.equal(conflict.isError, true);
  const stale = await client.callTool({ name: 'record_card_payment', arguments: {
    expectedRevision: 1, idempotencyKey: 'stale-001', cardId: 'sample', amount: 1
  } });
  assert.equal(stale.isError, true);
  const web = await fetch(base + '/api/ledger', { method: 'PUT', headers: owner, body: JSON.stringify({ revision: 1, ledger }) });
  assert.equal(web.status, 409);
  await restart();
  client = await connect(write);
  assert.equal((await run(client, 'record_purchase_for_other', args)).duplicate, true);
  let revision = 2;
  const book = async (name: string, fields: Record<string, unknown>) => {
    const result = await run(client, name, { ...fields, expectedRevision: revision, idempotencyKey: 'operation-' + revision });
    assert.equal(result.revision, ++revision);
    return result.resultId;
  };
  await book('record_reimbursement', { amount: 4000, purchaseId });
  const partial = await run(client, 'list_receivables', { query: 've tau' });
  assert.deepEqual(partial.items, [{ purchaseId, cardId: 'sample', date: todayVN(), note: 'Vé tàu', expected: 9000, received: 4000, remaining: 5000 }]);
  const excess = await client.callTool({ name: 'record_reimbursement', arguments: {
    amount: 5001, purchaseId, expectedRevision: revision, idempotencyKey: 'operation-' + revision
  } });
  assert.equal(excess.isError, true);
  assert.equal((await record()).revision, revision);
  await book('record_reimbursement', { amount: 5000, purchaseId });
  assert.deepEqual((await run(client, 'list_receivables')).items, []);
  const cardId = 'sample';
  await book('record_cashback', { cardId, destination: 'card', amount: 2000 });
  await book('record_cashback', { cardId, destination: 'cash', amount: 700 });
  await book('record_card_fee', { cardId, amount: 200 });
  await book('update_payment_due', { cardId, dueDate: todayVN(), dueAsOf: todayVN(), dueAmount: 3500 });
  assert.equal((await run(client, 'get_overview')).freeCash, 36500);
  await book('record_card_payment', { cardId, amount: 8000 });
  assert.equal((await run(client, 'get_overview')).freeCash, 36500);
  const original = await book('record_expense', { cardId, method: 'card', amount: 1200 });
  await book('record_expense', { method: 'cash', amount: 1300 });
  await book('record_refund', { purchaseId: original, amount: 600 });
  const final = await run(client, 'get_overview');
  assert.equal(final.cash, 40400);
  assert.equal(final.remainingBudget, 600);
  assert.equal(final.knownDebt, 5800);
  assert.equal(final.freeCash, 34600);
  assert.deepEqual(final.monthly, { personalSpend: 1900, thirdPartySpend: 10000, reimbursements: 9000, cashback: 2700, commission: 1000, cardFees: 200, netCashback: 1500 });
  const [dueRow]=(await run(client, 'list_payments_due')).items as Record<string,unknown>[];
  assert.deepEqual({...dueRow,schedule:undefined}, { cardId, name: 'Thẻ mẫu', dueDate: todayVN(), dueAsOf: todayVN(), dueAmount: 3500, verified: true,schedule:undefined });
  assert.ok(dueRow.schedule);
  const matches = await run(client, 'search_transactions', { kind: 'reimbursement', cardId, limit: 1 });
  assert.equal(matches.nextOffset, 1);
  assert.equal((await record()).revision, revision);
});

test('profile validation, bounded results, no arbitrary ledger writes and no legacy data loss', async t => {
  const { connect, record, base } = await fixture(t);
  const invalidProfile = { ...ledger, cards: [{ ...ledger.cards[0], name: '0'.repeat(16) }] };
  const rejected = await fetch(base + '/api/ledger', {
    method: 'PUT', headers: owner, body: JSON.stringify({ revision: 1, ledger: invalidProfile })
  });
  assert.equal(rejected.status, 400);
  const client = await connect(write);
  const profile = { cardId: 'sample', expectedRevision: 1, idempotencyKey: 'profile-001', issuer: 'Ngân hàng mẫu',
    product: 'Thẻ xanh', terms: 'Điều kiện mẫu', artUrl: 'https://issuer.example/art.png',
    sourceUrl: 'https://issuer.example/product', verifiedOn: todayVN() };
  for (const invalid of [{ sourceUrl: null }, { verifiedOn: '2099-01-01' }, { notes: 'OTP: do not store' },
    { artUrl: 'data:image/png;base64,invalid' }, { artUrl: 'https://localhost/a' }, { artUrl: 'https://127.0.0.1/a' },
    { artUrl: 'https://issuer.example/private?key=test' }, { sourceUrl: 'javascript:void(0)' },
    { notes: '0'.repeat(16) }, { openingDebt: 123 }, { idempotencyKey: undefined }, { expectedRevision: undefined }]) {
    const bad = await client.callTool({ name: 'update_card_profile', arguments: { ...profile, ...invalid } });
    assert.equal(bad.isError, true);
  }
  assert.equal((await client.callTool({ name: 'search_transactions', arguments: { limit: 21 } })).isError, true);
  assert.deepEqual(await record(), { revision: 1, ledger });
  await run(client, 'update_card_profile', profile);
  await run(client, 'update_card_profile', { cardId: 'sample', notes: 'Test', expectedRevision: 2, idempotencyKey: 'profile-002' });
  const card = await run(client, 'get_card_profile', { cardId: 'sample' });
  const saved = await record();
  assert.equal(saved.revision, 3);
  assert.equal(saved.ledger.cards[0].openingDebt, 5000);
  assert.deepEqual(card.profile, saved.ledger.cards[0].profile);
  assert.equal(saved.ledger.cards[0].profile?.artUrl, profile.artUrl);
  assert.equal((await run(client, 'list_cards', { query: 'the xanh' })).nextOffset, null);
  assert.equal(((await run(client, 'list_cards', { query: 'the xanh' })).items as unknown[]).length, 1);
  assert.equal((await run(client, 'get_overview')).freeCash, 35000);
});

test('MCP write and request budgets ignore token rotation and forwarded addresses', async t => {
  const { provider, post, record } = await fixture(t);
  const token = await provider.token(write);
  const invalid = call('record_expense', {});
  for (let i = 0; i < 30; i++) assert.equal((await post(invalid, token)).status, 200);
  const limited = await post(invalid, await provider.token(write), { 'x-forwarded-for': '192.0.2.1' });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  assert.equal((await post(call('get_overview'), token)).status, 200);
  for (let i = 0; i < 88; i++) assert.equal((await post(call('get_overview'))).status, 401);
  assert.equal((await post(call('get_overview'), token)).status, 429);
  assert.equal((await record()).revision, 1);
});

test('route-scoped limiter runs before OAuth, caps invalid tokens and recovers after window', async t => {
  const { provider, post, base, record } = await fixture(t);
  t.mock.timers.enable({ apis: ['Date'] });
  const valid = await provider.token(read);
  const invalid = await provider.token(read, { sub: 'other-subject' });
  const first = await post(call('get_overview'), invalid);
  assert.equal(first.status, 401);
  assert.equal(first.headers.get('x-ratelimit-limit'), '120');
  assert.equal(first.headers.get('x-ratelimit-remaining'), '119');
  for (let i = 0; i < 119; i++) {
    const response = await post(call('get_overview'), invalid, { 'x-forwarded-for': '192.0.2.' + (i+1) });
    assert.equal(response.status, 401);
  }
  const blocked = await post(call('get_overview'), valid);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  // Health, discovery and the browser API do not share the MCP budget.
  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-ratelimit-limit'), null);
  assert.equal((await fetch(base + metadata)).status, 200);
  assert.equal((await record()).revision, 1);
  t.mock.timers.tick(61_000);
  const recovered = await post(call('get_overview'), await provider.token(read));
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get('x-ratelimit-remaining'), '119');
  assert.equal((await record()).revision, 1);
});

test('partial profile clears preserve omitted fields and final removal survives reload and retry', async t => {
  const { connect, record, restart } = await fixture(t);
  const client = await connect(write);
  const initial = await record();
  const name = 'update_card_profile';
  const card = { cardId: 'sample' };
  const add = { ...card, expectedRevision: 1, idempotencyKey: 'add-profile', issuer: 'Ngân hàng mẫu', product: 'Thẻ xanh' };
  assert.equal((await run(client, name, add)).revision, 2);
  const partial = { ...card, expectedRevision: 2, idempotencyKey: 'clear-issuer', issuer: null };
  assert.equal((await run(client, name, partial)).revision, 3);
  const saved = await record();
  const profile = saved.ledger.cards[0].profile;
  assert.equal(profile?.issuer, null);
  assert.equal(profile?.product, add.product);
  assert.deepEqual((await run(client, 'get_card_profile', card)).profile, profile);

  const clear = { ...card, expectedRevision: 3, idempotencyKey: 'clear-product', product: null };
  for (const args of [{ ...clear, expectedRevision: 2 }, { ...clear, idempotencyKey: partial.idempotencyKey }]) {
    assert.equal((await client.callTool({ name, arguments: args })).isError, true);
  }
  assert.deepEqual(await record(), saved);
  assert.equal((await run(client, name, clear)).revision, 4);
  await restart();
  const reconnected = await connect(write);
  const retry = await run(reconnected, name, clear);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.recordedRevision, 4);
  assert.deepEqual(await record(), { ...initial, revision: 4 });
  assert.equal((await run(reconnected, 'get_card_profile', card)).profile, null);
});

test('offline consent is advertised per tool without changing ledger permissions', async t => {
  const { connect, post, provider, base } = await fixture(t, true);
  const client = await connect(read);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 31);
  for (const tool of tools) {
    const scopes = tool.name.includes('_glance_link') ? [read, 'glance:manage'] : tool.annotations?.readOnlyHint ? [read] : [read, 'ledger:write'];
    assert.deepEqual(tool._meta?.securitySchemes, [{ type: 'oauth2', scopes: [...scopes, 'offline_access'] }]);
  }
  assert.deepEqual((await (await fetch(base + metadata)).json()).scopes_supported, [read]);
  assert.equal((await post(call('list_cards'), await provider.token('offline_access'))).status, 401);
  assert.equal((await post(call('record_card_payment'), await provider.token(read + ' offline_access'))).status, 403);
});

test('private dashboard link lifecycle needs its own OAuth scope, works across web/MCP and does not change the ledger', async t => {
  const f = await fixture(t);
  const { provider, post, connect, record } = f;
  const management = read + ' glance:manage';
  const before = await record();
  const statusName = 'get_glance_link_status', issueName = 'issue_glance_link', revokeName = 'revoke_glance_link';
  const caller = await connect(management);
  const listed = (await caller.listTools()).tools.filter(x => x.name.includes('_glance_link'));
  assert.equal(listed.length, 3);
  for (const descriptor of listed) {
    assert.deepEqual(descriptor._meta?.securitySchemes, [{ type: 'oauth2', scopes: [read, 'glance:manage'] }]);
    assert.equal(descriptor.annotations?.readOnlyHint, descriptor.name === statusName);
    assert.equal(descriptor.annotations?.destructiveHint, descriptor.name !== statusName);
    for (const scope of [read, write, read + ' glance:manage:other']) {
      const result = await post(call(descriptor.name), await provider.token(scope));
      assert.equal(result.status, 403);
      assert.match(result.headers.get('www-authenticate')!, /insufficient_scope.*ledger:read glance:manage/);
    }
  }
  assert.equal((await post(call('record_expense'), await provider.token(management))).status, 403);
  let status = await run(caller, statusName);
  assert.equal(status.active, false);
  assert.equal(status.generation, 0);
  for (const args of [{}, { expectedGeneration: 9 }, { expectedGeneration: 0, unknown: true }]) {
    assert.equal((await caller.callTool({ name: issueName, arguments: args })).isError, true);
  }
  const issue = await run(caller, issueName, { expectedGeneration: 0 });
  assert.equal(issue.generation, 1);
  assert.equal(issue.active, true);
  const link = new URL(String(issue.link));
  assert.equal(link.origin, new URL(provider.config.resource).origin);
  assert.equal(link.pathname, '/glance');
  assert.equal(link.search, '');
  assert.match(link.hash, /^#ccg_[A-Za-z0-9_-]{43}$/);
  const view = { authorization: 'Bearer ' + link.hash.slice(1) };
  const readView = await fetch(f.base + '/api/glance', { headers: view });
  assert.equal(readView.status, 200);
  assert.equal((await readView.json()).freeCash, 35000);
  assert.equal((await fetch(f.base + '/api/ledger', { headers: view })).status, 401);
  assert.equal((await post(call(statusName), link.hash.slice(1))).status, 401);
  status = await run(caller, statusName);
  assert.equal(status.generation, 1);
  assert.ok(!('link' in status) && !('token' in status));
  for (const args of [{ expectedGeneration: 0 }, { expectedGeneration: 1 }, { expectedGeneration: 0, replaceExisting: true }]) {
    assert.equal((await caller.callTool({ name: issueName, arguments: args })).isError, true);
  }
  assert.equal((await fetch(f.base + '/api/glance', { headers: view })).status, 200);
  // Owner website rotates the shared capability and invalidates the MCP-issued link.
  const web = await fetch(f.base + '/api/glance-access', { method: 'POST', headers: owner, body: '{}' });
  assert.equal(web.status, 200);
  const existing = await web.json();
  assert.equal(existing.generation, 2);
  assert.equal((await fetch(f.base + '/api/glance', { headers: view })).status, 401);
  assert.equal((await caller.callTool({ name: revokeName, arguments: { expectedGeneration: 1 } })).isError, true);
  await f.restart();
  const again = await f.connect(management);
  assert.equal((await run(again, statusName)).generation, 2);
  assert.equal((await fetch(f.base + '/api/glance', { headers: { authorization: 'Bearer ' + existing.token } })).status, 200);
  const rotated = await run(again, issueName, { expectedGeneration: 2, replaceExisting: true });
  assert.equal(rotated.generation, 3);
  assert.equal((await fetch(f.base + '/api/glance', { headers: { authorization: 'Bearer ' + existing.token } })).status, 401);
  const latestView = { authorization: 'Bearer ' + new URL(String(rotated.link)).hash.slice(1) };
  assert.equal((await fetch(f.base + '/api/glance', { headers: latestView })).status, 200);
  const revoked = await run(again, revokeName, { expectedGeneration: 3 });
  assert.equal(revoked.generation, 4);
  assert.equal(revoked.active, false);
  assert.equal((await fetch(f.base + '/api/glance', { headers: latestView })).status, 401);
  assert.equal((await run(again, revokeName, { expectedGeneration: 4 })).generation, 4);
  assert.deepEqual(await record(), before);
});

test('reward policy tools use owner scope, revision and idempotency; forecasts never post money',async t=>{
  const f=await fixture(t);
  const {connect,record,post,provider}=f;
  const client=await connect(write);
  const date=todayVN(), start=date.slice(0,7)+'-01';
  const next=new Date(start);next.setUTCMonth(next.getUTCMonth()+1);
  const end=new Date(next.getTime()-86400000).toISOString().slice(0,10);
  const through=new Date(Date.parse(start)-86400000).toISOString().slice(0,10);
  const initial=await record();
  const cycle={policyId:'sacom-amex-2026-12',start,end,tier:null,selected:[],through,qualifyingSpend:0,buckets:{},confirmedEarned:null,availablePoints:null};
  const denied=await post(call('update_reward_cycle'),await provider.token(read));
  assert.equal(denied.status,403);
  const policy=await run(client,'get_reward_policies',{policyId:cycle.policyId});
  assert.equal((policy.items as unknown[]).length,1);
  await run(client,'update_reward_cycle',{cardId:'sample',cycle,expectedRevision:1,idempotencyKey:'operation-' + 1});
  const expense=await run(client,'record_expense',{method:'card',cardId:'sample',amount:100000,date,expectedRevision:2,idempotencyKey:'operation-' + 2});
  const fact={entryId:expense.resultId,postedOn:date,mcc:'4511',category:'airline',eligibility:'confirmed',qualifiesSpend:'yes',channel:'domestic',selected:null,dayOrder:null,expectedRevision:3,idempotencyKey:'operation-' + 3};
  const updated=await run(client,'update_reward_fact',fact);
  assert.equal(updated.revision,4);
  const replay=await run(client,'update_reward_fact',fact);assert.equal(replay.duplicate,true);
  const before=await record();
  const overview=await run(client,'get_reward_overview',{cardId:'sample',date});
  assert.equal((overview.items as {projection:{estimatedEarned:number}}[])[0].projection.estimatedEarned,20000);
  const preview=await run(client,'estimate_reward',{cardId:'sample',amount:50000,postedOn:date,mcc:'4511',category:'airline',eligibility:'confirmed',qualifiesSpend:'yes',channel:'domestic',selected:null,dayOrder:null});
  assert.equal(preview.estimate,10000);assert.deepEqual(await record(),before);
  await run(client,'record_cashback',{cardId:'sample',amount:10000,destination:'card',expectedRevision:4,idempotencyKey:'operation-' + 4});
  await run(client,'record_cashback_reversal',{cardId:'sample',amount:3000,destination:'card',expectedRevision:5,idempotencyKey:'operation-' + 5});
  const recorded=await record();
  assert.equal(recorded.ledger.entries.length,initial.ledger.entries.length+3);
  const get=await run(client,'get_overview');
  assert.equal((get.monthly as {cashback:number}).cashback,7000);
  await f.restart();
  assert.deepEqual(await record(),recorded);
});

test('credit fund MCP records self purchases, debit funding, profit draws and credit payments without personal budget entries',async t=>{
 const f=await fixture(t);
 const client=await f.connect(write);
 let rev=1;
 const writeTool=async(name:string,args:Record<string,unknown>)=>{const v=await run(client,name,{...args,expectedRevision:rev,idempotencyKey:'credit-flow-'+rev});rev=Number(v.revision);return v;};
 const o=await writeTool('record_self_purchase',{cardId:'sample',amount:1000,note:'Synthetic self purchase'});
 let overview=await run(client,'get_overview');
 assert.equal(overview.outstandingSelfFunding,1000);assert.equal(overview.outstandingReceivables,0);
 assert.equal(overview.netLedgerAssets,35000);
 const pending=await run(client,'list_self_funding');
 assert.equal((pending.items as {remaining:number}[])[0].remaining,1000);
 await writeTool('record_self_topup',{purchaseId:o.resultId,amount:1000});
 overview=await run(client,'get_overview');assert.equal(overview.outstandingSelfFunding,0);assert.equal(overview.cash,41000);
 await writeTool('record_card_payment',{cardId:'sample',amount:6000});
 await writeTool('record_cashback',{cardId:'sample',amount:500,destination:'cash'});
 await writeTool('record_profit_draw',{amount:300});
 await writeTool('record_capital_flow',{amount:2000,direction:'in'});
 assert.equal((await client.callTool({name:'record_profit_draw',arguments:{amount:201,expectedRevision:rev,idempotencyKey:'overdraw-fixture'}})).isError,true);
 overview=await run(client,'get_overview');
 assert.equal((overview.creditProfit as {realised:number}).realised,500);
 assert.equal((overview.creditProfit as {retained:number}).retained,200);
 assert.equal((overview.creditProfit as {capitalIn:number}).capitalIn,2000);
 assert.equal((overview.monthly as {personalSpend:number}).personalSpend,0);
 assert.equal(overview.netLedgerAssets,37200);
});


test('card tracking writes are revision guarded and never change balances or confirmed due amounts', async t=>{
 const {connect,record}=await fixture(t);
 const client=await connect(write);
 const day=todayVN();
 const before=await run(client,'get_overview');
 const args={cardId:'sample',statementDay:7,paymentDays:25,observation:{status:'full',asOf:day,cycleEnd:null},expectedRevision:1,idempotencyKey:'tracking-' + 1};
 const saved=await run(client,'update_card_tracking',args);assert.equal(saved.revision,2);
 const retry=await run(client,'update_card_tracking',args);assert.equal(retry.duplicate,true);
 const after=await run(client,'get_overview');
 assert.equal(after.cash,before.cash);assert.equal(after.knownDebt,before.knownDebt);assert.equal(after.netLedgerAssets,before.netLedgerAssets);
 const actual=(await record()).ledger.cards[0];assert.equal(actual.statementDay,7);assert.equal(actual.tracking?.paymentDays,25);
 assert.equal(actual.dueAmount,null);assert.equal(actual.tracking?.observation?.status,'full');
 const result=await run(client,'get_reward_overview',{cardId:'sample'});
 assert.equal((result.items as {progress:{status:string}}[])[0].progress.status,'full');
});
