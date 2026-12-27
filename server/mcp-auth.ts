import { createRemoteJWKSet, jwtVerify } from 'jose';

export type McpConfig = {
  resource: string;
  issuer: string;
  jwksUrl: string;
  ownerSubject: string;
  requestOfflineAccess?: boolean;
};

function endpoint(value: string, allowLoopback = false) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || /[?#\s]/.test(value)) return false;
  if (value !== url.href && value !== url.origin) return false;
  return url.protocol === 'https:' ||
    (allowLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1' && !!url.port);
}

function validate(config: McpConfig, localKeys = false): McpConfig {
  if (!endpoint(config.resource) || new URL(config.resource).pathname !== '/mcp' ||
      !endpoint(config.issuer) || !endpoint(config.jwksUrl, localKeys) ||
      typeof config.ownerSubject !== 'string' || !/^[!-~]{1,255}$/.test(config.ownerSubject)) {
    throw new Error('Invalid MCP OAuth configuration');
  }
  return config;
}

export function mcpConfigFromEnv(env: NodeJS.ProcessEnv): McpConfig | undefined {
  if (env.MCP_ENABLED !== 'true') return undefined;
  return validate({
    requestOfflineAccess: env.MCP_REQUEST_OFFLINE_ACCESS === 'true',
    resource: env.MCP_RESOURCE ?? '',
    issuer: env.MCP_ISSUER ?? '',
    jwksUrl: env.MCP_JWKS_URL ?? '',
    ownerSubject: env.MCP_OWNER_SUBJECT ?? ''
  });
}

export function createMcpAuth(config: McpConfig) {
  // The environment parser above always requires TLS. Only a directly injected
  // provider can use a loopback key server for isolated integration tests.
  const { resource, issuer, jwksUrl, ownerSubject } = validate(config, true);
  const keys = createRemoteJWKSet(new URL(jwksUrl), { timeoutDuration: 3000, cacheMaxAge: 300_000 });
  const discovery = new URL('/.well-known/oauth-protected-resource/mcp', resource).href;
  const metadata = {
    resource,
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: ['ledger:read']
  };
  function challenge(write: boolean | 'glance' = false) {
    const prefix = 'Bearer resource_metadata="' + discovery + '", ';
    if (write === 'glance') return prefix + 'error="insufficient_scope", scope="ledger:read glance:manage", error_description="Grant dashboard link management separately"';
    return prefix + (write
      ? 'error="insufficient_scope", scope="ledger:read ledger:write", error_description="Grant write access to update the ledger"'
      : 'scope="ledger:read"');
  }

  async function verify(authorization: string | undefined): Promise<{ canWrite: boolean; canManageGlance: boolean } | null> {
    const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization ?? '')?.[1];
    if (!token) return null;
    try {
      const { protectedHeader, payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'], issuer, audience: resource, subject: ownerSubject,
        requiredClaims: ['exp', 'iat', 'scope']
      });
      // jose checks audience membership. This resource must be the only audience.
      if (Array.isArray(payload.aud) && payload.aud.length !== 1) return null;
      if (!Number.isSafeInteger(payload.exp) || !Number.isSafeInteger(payload.iat) ||
          payload.iat! > Math.floor(Date.now() / 1000)) return null;

      // Require an explicit access-token marker, either RFC 9068 or Keycloak's
      // signed Bearer claim. Reject contradictory types and proof-bound tokens.
      const type = protectedHeader.typ?.toLowerCase();
      const access = type === 'at+jwt' || type === 'application/at+jwt';
      if (!access && !(type === 'jwt' && payload.typ === 'Bearer')) return null;
      if ((payload.typ !== undefined && payload.typ !== 'Bearer') ||
          (payload.token_use !== undefined && payload.token_use !== 'access') || payload.cnf !== undefined) return null;
      if (typeof payload.scope !== 'string' || !/^[!-~]+(?: [!-~]+)*$/.test(payload.scope)) return null;
      const scopes = new Set(payload.scope.split(' '));
      return scopes.has('ledger:read') ? { canWrite: scopes.has('ledger:write'), canManageGlance: scopes.has('glance:manage') } : null;
    } catch {
      // Treat invalid signatures, unknown keys and unavailable JWKS identically.
      // Verification exceptions may contain the token's private claims.
      return null;
    }
  }
  return { metadata, challenge, verify };
}
