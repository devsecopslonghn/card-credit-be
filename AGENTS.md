# Card Credit v2 backend

Own Fastify API, SQLite persistence, statement extraction and email workers. Node 24.
The v1 Mongo/MCP app was replaced at the owner's request after draft data was reset.
Keep shared/domain.ts canonical; the FE repository mirrors the HTTP boundary only.
Run npm ci then ./.agent/gates/verify.sh (lint, types, behavioral tests, compiled build).
Do not add FE source here. Keep money/date/payment invariants and idempotency tests.
Never commit .env, databases, backups or credentials. Samples require explicit demo seed.
Publishing an image does not deploy it; exact release metadata is emitted by CI.
