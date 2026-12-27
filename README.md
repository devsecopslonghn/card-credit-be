# Card Credit API

Node 24.12+, npm ci, npm run dev. GET /api/hello returns the greeting.
GET /api/health checks SQLite. Only schema_migrations is initialized.
Use DATABASE_PATH for persistent storage. No accounts, mail or financial routes.
Before adding private data require authorization and backups.
Release via master CI and a separate chart PR pinned to release-metadata.
