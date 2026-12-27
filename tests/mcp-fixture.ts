import { once } from 'node:events';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import type { McpConfig } from '../server/mcp-auth.js';

// Ephemeral signer with a real local public-key endpoint. No private material
// leaves the test process or becomes part of the application build.
export async function createProvider() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const kid = 'fixture';
  const jwks = { keys: [{ ...await exportJWK(publicKey), kid, alg: 'RS256', use: 'sig' }] };
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/keys') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(jwks));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  const config: McpConfig = {
    resource: 'https://ledger.example.test/mcp',
    issuer: 'https://identity.example.test/realms/ledger',
    ownerSubject: 'synthetic-owner',
    jwksUrl: 'http://127.0.0.1:' + address.port + '/keys'
  };
  function token(scope: string, overrides: JWTPayload = {}, type = 'JWT') {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      iss: config.issuer, sub: config.ownerSubject, aud: config.resource,
      typ: 'Bearer', scope, iat: now, exp: now + 300, ...overrides
    }).setProtectedHeader({ alg: 'RS256', kid, typ: type }).sign(privateKey);
  }
  function close() {
    return new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  return { config, token, close };
}
