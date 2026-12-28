import rateLimit from '@fastify/rate-limit';
import * as oidc from 'openid-client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { McpConfig } from './mcp-auth.js';

export function registerLogin(parent: FastifyInstance, identity: McpConfig,
  establish: (req: FastifyRequest) => string) {
  const { issuer, ownerSubject, jwksUrl } = identity;
  const callback = new URL('/api/oidc/callback', identity.resource);
  const endpoint = issuer + '/protocol/openid-connect/';
  const config = new oidc.Configuration({
    issuer, authorization_endpoint: endpoint + 'auth', token_endpoint: endpoint + 'token',
    jwks_uri: jwksUrl, authorization_response_iss_parameter_supported: true
  }, 'card-credit-web', { token_endpoint_auth_method: 'none' }, oidc.None());
  oidc.enableNonRepudiationChecks(config);
  config.timeout = 10;
  const pending = new Map<string, {state: string; nonce: string; verifier: string; expires: number}>();
  const cookie = (value: string, age: number) =>
    `__Host-cc_login=${value}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}`;

  parent.register(async app => {
    await app.register(rateLimit, { global: false, hook: 'onRequest', skipOnError: false });
    app.get('/api/oidc/login', {
      config: { rateLimit: { max: 60, timeWindow: 60_000, keyGenerator: () => 'oidc-login' } }
    }, async (req, reply) => {
      if (req.method !== 'GET') return reply.code(405).send();
      const now = Date.now();
      for (const [id, flow] of pending) if (flow.expires <= now) pending.delete(id);
      if (pending.size >= 512) return reply.code(429).send();
      const id = oidc.randomState(), state = oidc.randomState(), nonce = oidc.randomNonce();
      const verifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(config, {
        scope: 'openid card-credit:web', redirect_uri: callback.href, state, nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256'
      });
      pending.set(id, { state, nonce, verifier, expires: now + 300_000 });
      return reply.header('Set-Cookie', cookie(id, 300)).redirect(url.href);
    });

    app.get('/api/oidc/callback', {
      config: { rateLimit: { max: 60, timeWindow: 60_000, keyGenerator: () => 'oidc-callback' } }
    }, async (req, reply) => {
      const id = req.headers.cookie?.match(/(?:^|;\s*)__Host-cc_login=([^;]+)/)?.[1] ?? '';
      const flow = pending.get(id);
      pending.delete(id);
      reply.header('Referrer-Policy', 'no-referrer').header('Set-Cookie', cookie('', 0));
      const denied = '/?login=failed';
      if (!flow || flow.expires <= Date.now()) return reply.redirect(denied);
      const url = new URL(callback);
      url.search = new URL(req.url, callback).search;
      try {
        const tokens = await oidc.authorizationCodeGrant(config, url, {
          expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true
        });
        if (tokens.claims()?.sub !== ownerSubject || !tokens.scope?.split(' ').includes('card-credit:web')) {
          return reply.redirect(denied);
        }
        return reply.header('Set-Cookie', establish(req)).redirect('/');
      } catch {
        return reply.redirect(denied);
      }
    });
  });
}
