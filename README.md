# Card Credit API

Single-owner personal ledger. Node 24.12+, npm ci, npm run dev.
The existing SQLite file is retained; the migration adds the owner_ledger table
without deleting existing tables. Save operations use a revision compare-and-set
to avoid overwriting another browser's changes. All stored money is integer VND.
The opening snapshot represents one point in time, not historical transactions.
Reimbursements are separate cash receipts; card payments reduce cash and debt
together; card cashback reduces debt and cash cashback increases cash.

Set a random 32–1024 character visible ASCII (no whitespace) `CARD_CREDIT_ACCESS_KEY` through an environment
secret. Without it private routes fail closed. The login issues an HttpOnly
SameSite=Strict Secure cookie for seven days. Sessions are revocable, with
up to 32 keyed token digests persisted in SQLite. A JSON ledger export excludes
sessions. Rotate the key after restoring a volume. Failed Bearer and login
attempts share a rolling cap of ten failures per minute per process. Existing
browser sessions continue to work during throttling. Cookie writes and sign-out
require an Origin matching the original HTTPS Host, preserved by the proxy. For local HTTP only, set
`COOKIE_SECURE=false`. Owner tools may instead use Authorization: Bearer <key>.
Never commit the key or a real ledger. GET /api/health remains public.
GET /api/ledger returns the revision and ledger for the authenticated owner.
PUT /api/ledger requires the current destination revision and a validated
ledger. A 409 means reload and reconcile before retrying. The 8 MiB JSON
request limit applies to the full record. Never replay a backup revision.

Record only posted amounts through today's Vietnamese date. An initial
receivable represents the amount still owed at opening, independent of the
card debt. New purchases reduce the receivable by the agreed commission.
Use distinct notes for otherwise identical opening items. A refund references
its original purchase, follows the original payment method and reverses only
the explicitly cancelled commission. Reject refunds that would leave an
over-collected receivable. Record only statement observations as due amounts,
including a verified zero. Payments never rewrite those observations.

Export the GET result as private JSON, verify restoration against a disposable
database before any production data entry, and maintain volume backups too.

`npm run check` runs lint, types, tests and build. Release via master CI and a
separate chart PR pinned to release metadata; don't introduce real data until
owner access and backup/restore have been independently checked in the target.

## Optional private MCP integration

See [the tool contract](docs/mcp.md) and [OAuth setup](docs/oauth.md).
The HTTP endpoint and its discovery routes are absent by default. MCP uses
an external identity provider and never accepts the web key or cookie.
The MCP SDK implements Streamable HTTP, jose verifies signed access tokens,
and Zod provides strict inputs and the matching JSON schemas.

Card profiles are optional fields attached to stable card IDs. Legacy data
and backup shapes remain valid. The server never fetches product links.
Run the normal verification gate for synthetic MCP client, HTTP and SQLite
tests. Use no production database, identity, card number or bank secret.

### Private quick-view dashboard

The normal owner sign-in and OAuth MCP remain unchanged. The owner can create,
replace, or revoke one independent read-only capability via the authenticated
owner API (`GET/POST/DELETE /api/glance-access`; POST uses JSON). Its 256-bit
random secret is shown only once; SQLite stores a digest bound to the owner
key, outside the ledger JSON. No link exists until the owner creates it.
An owner-key change or link rotation invalidates old links.

`GET /api/glance` accepts only the dashboard capability as a bearer header;
it returns a minimized financial summary and card aliases with the last
statement observations, not the full ledger, IDs, notes, or product metadata.
It never updates financial records. Use HTTPS, no caching, no public sharing,
and do not place the capability in URL query strings or logs.
