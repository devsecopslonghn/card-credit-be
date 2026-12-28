// Disposable Playwright server only. Excluded from dist and the runtime image.
import { createApp } from '../server/app.js';
const app = createApp(':memory:', { accessKey: 'synthetic-test-key-not-a-production-secret', secureCookie: false });
app.get("/api/oidc/login", async (_req, reply) => {
  const login = await app.inject({method:"POST",url:"/api/session",payload:{token:"synthetic-test-key-not-a-production-secret"}});
  return reply.header("Set-Cookie", String(login.headers["set-cookie"])).redirect("/");
});
await app.listen({host:'127.0.0.1', port:4311});
