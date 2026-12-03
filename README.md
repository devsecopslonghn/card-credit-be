# Card Credit backend v2

Statement-first personal card manager: import email/PDF/text into review drafts,
confirm due dates/balances, record partial/full payments and send scheduled email.
Fastify + TypeScript + SQLite, one owner, VND and Asia/Ho_Chi_Minh.

## Run

Node 24.12–24.x. `npm ci && npm run build`. Copy `.env.example` to `.env`, generate
an owner hash with `npm run password`, set APP_ORIGIN to the FE public origin and
run `npm start`. API listens on 4310. FE: devsecopslonghn/card-credit-fe.
There is no registration or legacy /api/auth/me/MCP API; session bootstrap is
GET /api/session. Keep FE/BE v2 images together in the v2 chart.

The owner may explicitly opt into `PUBLIC_ACCESS=true` to allow anyone opening
the site to read and change the app without a password. This is off by default.
It does not enable demo or seed data, and real persistence and email workers stay
active. Origin validation and rate limits still apply. Password mode is restored
by setting it to false with a valid OWNER_PASSWORD_HASH.

For local empty demo use DEMO_MODE=true (loopback only); samples additionally require
SEED_DEMO_DATA=true. Never use demo mode for public deployment. IMAP receives a
dedicated forwarded-statement mailbox; SMTP sends reminders. Both require credentials.
Every import needs owner confirmation. PDF password is not retained; OCR is unsupported.
Payments are recorded, not bank transfers. Unreconciled carried balances are rejected
to prevent double-counting. SMTP delivery is retryable, not exactly-once.

## Verify and operations

`./.agent/gates/verify.sh` after npm ci. Tests include parser/PDF, API auth/Origin,
payments/idempotency, reminders and safe reset. FE repository owns browser integration.
`DATABASE_PATH=... npm run backup -- ./backups/file.sqlite` makes a consistent backup.
Stop the app before `DATABASE_PATH=... npm run reset:data`; it checks the schema,
creates/validates a backup and clears all eight application tables.
The container runs compiled JS as uid 1000; mount /app/data persistently and use one
replica/Recreate. Health: /api/health. The image contains no FE or Nginx.

## Release

CI scans the source/image and publishes only the scanned OCI image on master push.
Download its release-metadata artifact for the commit SHA and digest, then update
v2/values.yaml in card-credit-helm-chart through a reviewed PR. It never changes the
legacy live chart automatically. Existing Mongo users have not been migrated to the
v2 single-owner password. SMTP/IMAP credentials and real statement formats need validation.
See docs/REBUILD.md and docs/DATA-RESET.md for the authorized clean-data baseline.
