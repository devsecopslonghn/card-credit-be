import assert from 'node:assert/strict';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../server/app.js';

test('web login requires Keycloak, the owner subject, role scope and a one-time browser flow', async t => {
  const issuer = 'https://id.example/realms/demo';
  const webIdentity = { issuer, jwksUrl: issuer + '/certs', ownerSubject:'owner', resource:'https://ledger.example/mcp' };
  const accessKey = 'synthetic-test-key-not-a-production-secret';
  const app = createApp(':memory:', {webIdentity, accessKey});
  t.after(() => app.close());
  assert.equal((await app.inject({url:'/api/session', method:'POST', payload:{token:accessKey}})).statusCode,404);
  assert.equal((await app.inject({url:'/api/ledger',headers:{authorization:'Bearer '+accessKey}})).statusCode,401);
  const keys = await generateKeyPair('RS256');
  const jwk = await exportJWK(keys.publicKey);
  let idToken = '', scope = '';
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    if (String(url) === webIdentity.jwksUrl) return Response.json({keys:[jwk]});
    assert.equal(String(url), issuer + '/protocol/openid-connect/token');
    return Response.json({id_token:idToken, token_type:'Bearer',access_token:'synthetic',scope});
  });
  for (const [subject, grant, allowed] of [['other',true,false],['owner',false,false],['owner',true,true]] as const) {
    const start = await app.inject('/api/oidc/login');
    const q = new URL(String(start.headers.location)).searchParams;
    assert.equal(q.get('code_challenge_method'),'S256');
    const headers = {cookie:String(start.headers['set-cookie']).split(';')[0]};
    scope = grant ? 'openid card-credit:web' : 'openid';
    idToken = await new SignJWT({nonce:q.get('nonce')}).setProtectedHeader({alg:'RS256'})
      .setSubject(subject).setIssuer(issuer).setIssuedAt().setExpirationTime('5m').setAudience('card-credit-web').sign(keys.privateKey);
    const url = '/api/oidc/callback?'+new URLSearchParams({iss:issuer,code:'test',state:q.get('state')!});
    const result = await app.inject({url,headers});
    assert.equal(result.headers.location,allowed?'/':'/?login=failed');
    assert.equal((await app.inject({url,headers})).headers.location,'/?login=failed');
    if (!allowed) continue;
    const cookie = result.cookies.find(c=>c.name==='cc_session')!;
    const auth = {cookie:'cc_session='+cookie.value,host:'ledger.example',origin:'https://ledger.example'};
    assert.equal((await app.inject({url:'/api/ledger',headers:auth})).statusCode,200);
    await app.inject({url:'/api/session',method:'DELETE',headers:auth});
    assert.equal((await app.inject({url:'/api/ledger',headers:auth})).statusCode,401);
  }
});

test('login bursts cannot consume the callback budget', async t => {
  const issuer = 'https://id.example/realms/demo';
  const webIdentity = { issuer, jwksUrl: issuer+'/certs', ownerSubject:'owner', resource:'https://ledger.example/mcp' };
  const app = createApp(':memory:', {webIdentity, accessKey:'x'.repeat(40)});
  t.after(() => app.close());
  for (const route of ['login','callback']) {
    const url = '/api/oidc/'+route;
    for (let i=0;i<60;i++) assert.equal((await app.inject(url)).statusCode,302);
    assert.equal((await app.inject(url)).statusCode,429);
  }
});
