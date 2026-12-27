# Private OAuth connection for Card Credit

Keep MCP disabled until a separate release and protected test are authorized.
The web ledger works independently. ChatGPT is the OAuth client, an external
identity provider (IdP) signs access tokens, and the backend verifies each
request. Never give ChatGPT the web access key or session cookie. Neither can
authorize MCP. Use disposable data and a synthetic IdP account for acceptance
testing. Keep account IDs, credentials, tokens and ledger data out of Git,
logs, screenshots and support messages.

## Pin the resource and issuer

Replace the reserved example domains through protected runtime configuration.
The issuer and resource names appear in public discovery. Keep the sole
permitted subject in a runtime Secret.

| Environment variable | Value |
| --- | --- |
| `MCP_ENABLED` | Only `true` enables MCP. Incomplete or invalid enabled configuration blocks startup. |
| `MCP_RESOURCE` | `https://ledger.example.test/mcp` |
| `MCP_ISSUER` | `https://identity.example.test/realms/ledger`, exactly the discovery issuer |
| `MCP_JWKS_URL` | `https://identity.example.test/realms/ledger/protocol/openid-connect/certs`, the trusted discovery `jwks_uri` |
| `MCP_OWNER_SUBJECT` | Immutable `sub` for this owner and client, 1–255 visible ASCII characters. Never substitute an email or display name. |

Use canonical HTTPS URLs without credentials, queries or fragments. Preserve
the issuer's exact path and trailing slash. The resource path is exactly
`/mcp`. Serve `/.well-known/oauth-protected-resource/mcp` on the same origin.
Forward Authorization and WWW-Authenticate unchanged. Disable private response
caching. Allow backend HTTPS egress to the pinned key endpoint. The verifier
caches keys up to five minutes. Publish new public keys before use and retain
previous keys until their access tokens expire.

## Configure Keycloak or a compatible authorization server

1. Use a dedicated realm with MFA and restrict the client to the owner. Check
   `<issuer>/.well-known/openid-configuration` for the exact issuer, authorization,
   token and JWKS endpoints, supported token endpoint authentication methods
   and `S256` in `code_challenge_methods_supported`. Require authorization code
   flow with PKCE. Return the exact `iss` on success and error redirects when
   advertising `authorization_response_iss_parameter_supported`.
   [OpenAI OAuth discovery and callbacks](https://developers.openai.com/plugins/build/auth)
2. **Register two clients.** For the resource server create an OIDC client
   named `ledger-resource` with interactive and credential grants off. Set
   its `resource_url` client attribute to `https://ledger.example.test/mcp`
   through realm import or the Admin REST API. For ChatGPT pre-register a
   confidential OIDC client named `ledger-chatgpt`. Enable client authentication,
   Standard flow, consent and PKCE method `S256`. Disable implicit flow,
   direct grants, service accounts and token exchange. Select a supported
   client-secret authentication method such as `client_secret_basic`. Keep
   the secret only in the IdP and ChatGPT's private OAuth configuration.
   Leave anonymous dynamic registration disabled. Keycloak documents a
   ChatGPT client metadata (CIMD) compatibility issue.
   [Keycloak MCP integration](https://www.keycloak.org/securing-apps/mcp-authz-server)
3. **Bind the audience.** Keycloak labels RFC 8707 support experimental.
   Verify the installed version supports `--features=resource-indicators`
   before enabling it in an isolated environment. On the ChatGPT client's
   dedicated scope add an Audience mapper with Included Client Audience set
   to `ledger-resource`, enabled for access tokens only. Require the same
   `resource=https://ledger.example.test/mcp` in authorization and token
   requests. Verify a mismatched target fails and the access token has only
   the requested resource in `aud`. Remove unrelated audience mappers. If
   the feature is unavailable or unsuitable, use a provider with equivalent
   resource binding. [Keycloak resource indicators](https://www.keycloak.org/securing-apps/mcp-authz-server)
4. **Separate read and write.** Create optional OIDC client scopes
   `ledger:read` and `ledger:write` with **Include in token scope** enabled.
   Attach them only to this client. For dashboard management, add optional
   scope `glance:manage` with Include in token scope enabled, not as a default.
   Grant read initially and require explicit consent to add ledger write or
   dashboard management separately. Refresh the private MCP tool list and
   authorize the additional scope when requested; existing read/write linkage
   continues to work without it. Minimize advertised OIDC scopes and enable those
   advertised to ChatGPT. Confirm the access token is an RS256 JWT with
   `iss`, `sub`, sole `aud`, integer-second `iat` and `exp`, and space-delimited
   `scope`. Use Keycloak's JWT header with signed `typ=Bearer` payload or the
   access-token header `typ=at+jwt`. ID tokens, refresh tokens and
   sender-constrained tokens are rejected.
   [Keycloak client scopes and token settings](https://www.keycloak.org/docs/latest/server_admin/index.html)
5. **Plan renewal and revocation.** Use short access lifetimes, for example
   five minutes. For unattended renewal advertise `offline_access` at the IdP,
   assign its optional client scope, include the realm role in the client's
   scope and grant it to the test user. Limit offline idle and maximum lifetimes,
   enable refresh-token rotation and verify renewal preserves audience and
   scopes. Offline grants survive logout. Revoke them at the IdP when removing
   the connection. Already issued JWTs can work until expiry. ChatGPT handles
   refresh with the IdP. Keep `offline_access` out of MCP resource metadata
   and challenges. [Keycloak offline access](https://www.keycloak.org/docs/latest/server_admin/index.html)
   and [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization)

## Link privately in ChatGPT

1. In an account permitted to add custom MCP servers, open **Plugins → + →
   Add custom MCP server**. Choose the HTTPS endpoint including `/mcp`, then
   **OAuth** and the predefined client ID and secret. Keep the connection
   personal. Do not publish it or share it with a workspace.
   [ChatGPT custom server setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
2. Copy the **exact** redirect URI displayed for the connection into Keycloak's
   Valid redirect URIs. Never use wildcards. The stable callback for eligible
   issuers is `https://chatgpt.com/connector_platform_oauth_redirect`.
   Otherwise the URI is specific to the connection,
   `https://chatgpt.com/connector/oauth/{callback_id}`. Copy the actual value
   from management. Do not register a literal placeholder or guess the ID.
   [OpenAI redirect rules](https://developers.openai.com/plugins/build/auth)
3. Review the risk warning and choose **Create as a plugin**. Sign in at the
   IdP with the synthetic owner, inspect discovered tools and install privately.
   Start a fresh chat and select the plugin with `@`. Refresh tool metadata
   after schema changes. If refresh support was added later, recreate the
   connection to refresh discovery and recheck its callback.
   [Connection and testing](https://developers.openai.com/plugins/deploy/connect-chatgpt)
   and [refresh troubleshooting](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Protected acceptance checklist

- An unauthenticated request receives HTTP 401 with a discovery link and
  `ledger:read`. An expired JWT, incorrect subject, wrong audience or token
  without read access exposes no ledger data.
- Confirm a read works. Attempt a write with read-only consent. Expect HTTP
  403, `insufficient_scope` and a challenge for both scopes. Verify the ledger
  stays unchanged. Grant write separately, approve one synthetic action,
  then check it appears exactly once through the web ledger.
- Verify refresh after access expiry and denial after revoking the grant and
  waiting out the issued access token. Confirm the web ledger remains usable
  with MCP disabled. Local JWKS tests cover token verification only. They
  cannot validate the actual IdP, ingress, ChatGPT callbacks or renewal.

## Optional ChatGPT renewal

Set MCP_REQUEST_OFFLINE_ACCESS=true to include offline_access in OAuth tool
descriptors for clients that derive consent from selected tools. Default off.
Refresh tools and reconnect to request new consent. Confirm an offline session
at the issuer. Clients may ignore descriptor updates or filter scopes.
Existing bearer tokens remain valid until expiry. A refresh grant alone never
authorizes ledger access. Disable this flag to stop advertising it and revoke
existing offline grants separately at the issuer.


## Dashboard management acceptance

In a disposable environment, grant `ledger:read glance:manage` to the owner
and verify that ordinary ledger writes are still denied without `ledger:write`.
With read/write only, the three dashboard-management tools must receive 403
with a challenge for `glance:manage`. Approve a synthetic issue, open the
fragment URL without a web session, then revoke it and confirm reader HTTP 401.
Do not rotate or expose real owner links during setup. Grant dashboard scope
to the intended private ChatGPT/Orca client only. Refresh the tool catalog
after deploying; a new consent prompt may appear for the additional scope.
