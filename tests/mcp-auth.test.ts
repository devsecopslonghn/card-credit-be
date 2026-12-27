import assert from 'node:assert/strict';
import test from 'node:test';
import { createMcpAuth, mcpConfigFromEnv } from '../server/mcp-auth.js';
import { createProvider } from './mcp-fixture.js';

const env = {
  MCP_ENABLED: 'true', MCP_RESOURCE: 'https://ledger.example.test/mcp',
  MCP_ISSUER: 'https://identity.example.test/realms/ledger',
  MCP_JWKS_URL: 'https://identity.example.test/realms/ledger/protocol/openid-connect/certs',
  MCP_OWNER_SUBJECT: 'synthetic-owner'
};

test('MCP is opt-in, validates the complete TLS configuration and fails closed', () => {
  assert.equal(mcpConfigFromEnv({}), undefined);
  assert.equal(mcpConfigFromEnv({ ...env, MCP_ENABLED: 'false' }), undefined);
  for (const overrides of [
    { MCP_RESOURCE: undefined }, { MCP_ISSUER: undefined }, { MCP_JWKS_URL: undefined },
    { MCP_OWNER_SUBJECT: undefined }, { MCP_OWNER_SUBJECT: ' ' },
    { MCP_RESOURCE: 'https://ledger.example.test/mcp/' },
    { MCP_RESOURCE: 'https://ledger.example.test/mcp?private' },
    { MCP_RESOURCE: 'https://user@ledger.example.test/mcp' },
    { MCP_ISSUER: 'http://identity.example.test' }, { MCP_ISSUER: 'https://identity.example.test#fragment' },
    { MCP_JWKS_URL: 'http://127.0.0.1:12345/keys' }, { MCP_JWKS_URL: 'not a URL' }
  ]) {
    assert.throws(() => mcpConfigFromEnv({ ...env, ...overrides }), /Invalid MCP OAuth configuration/);
  }
  const config = mcpConfigFromEnv(env)!;
  assert.throws(() => createMcpAuth({ ...config, jwksUrl: 'http://identity.example.test/keys' }));
  const { metadata, challenge } = createMcpAuth(config);
  assert.deepEqual(metadata, {
    resource: env.MCP_RESOURCE, authorization_servers: [env.MCP_ISSUER],
    scopes_supported: ['ledger:read'], bearer_methods_supported: ['header']
  });
  assert.equal(challenge(), 'Bearer resource_metadata="https://ledger.example.test/.well-known/oauth-protected-resource/mcp", scope="ledger:read"');
  assert.match(challenge(true), /error="insufficient_scope", scope="ledger:read ledger:write"/);
  assert.match(challenge('glance'), /insufficient_scope.*ledger:read glance:manage/);
  assert.match(challenge(true), /error_description="[^"]+"/);
});

test('only explicit access tokens with the exact owner, resource, lifetime and scopes authorize MCP', async t => {
  const { config, token, close } = await createProvider();
  t.after(close);
  const { verify } = createMcpAuth(config);
  const read = 'ledger:read';
  const write = 'ledger:read ledger:write';
  assert.deepEqual(await verify('Bearer ' + await token(read)), { canWrite: false, canManageGlance: false });
  assert.deepEqual(await verify('Bearer ' + await token('openid ledger:write ledger:read')), { canWrite: true, canManageGlance: false });
  assert.deepEqual(await verify('Bearer ' + await token('ledger:read ledger:write:other')), { canWrite: false, canManageGlance: false });
  const alternate = await token(write, { typ: undefined, aud: [config.resource] }, 'at+jwt');
  assert.deepEqual(await verify('Bearer ' + alternate), { canWrite: true, canManageGlance: false });
  assert.deepEqual(await verify('Bearer ' + await token('ledger:read glance:manage')), { canWrite: false, canManageGlance: true });
  assert.deepEqual(await verify('Bearer ' + await token('ledger:read glance:manage:other')), { canWrite: false, canManageGlance: false });
  for (const scope of ['glance:manage', 'ledger:write', 'openid', 'ledger:read:other', 'ledger:read\tledger:write']) {
    assert.equal(await verify('Bearer ' + await token(scope)), null);
  }

  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { sub: 'different-owner' }, { iss: config.issuer + '/' }, { aud: config.resource + '/' },
    { aud: [config.resource, 'other'] }, { exp: now - 1 }, { exp: undefined },
    { nbf: now + 120 }, { iat: now + 120 }, { iat: undefined }, { scope: [read] },
    { typ: 'ID' }, { typ: 'Refresh' }, { typ: undefined }, { token_use: 'id' }, { cnf: {} }
  ]) {
    assert.equal(await verify('Bearer ' + await token(write, claims)), null);
  }
  assert.equal(await verify('Bearer ' + await token(write, { typ: 'ID' }, 'at+jwt')), null);
  assert.equal(await verify('Bearer ' + await token(write, {}, 'id+jwt')), null);
});

test('wrong signing key, unavailable key set and non-OAuth credentials do not authorize MCP', async t => {
  const provider = await createProvider();
  const other = await createProvider();
  t.after(provider.close);
  t.after(other.close);
  const { verify } = createMcpAuth(provider.config);
  const token = await provider.token('ledger:read');
  for (const header of [undefined, token, 'Basic ' + token, 'Bearer synthetic-test-key', 'Bearer ' + await other.token('ledger:read')]) {
    assert.equal(await verify(header), null);
  }
  const unavailable = createMcpAuth({ ...provider.config, jwksUrl: provider.config.jwksUrl + '/missing' });
  assert.equal(await unavailable.verify('Bearer ' + token), null);
});
