import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../server/app.js";
import { readConfig } from "../server/config.js";
import { Store } from "../server/store.js";
import { hashPassword } from "../server/auth.js";
import { statementPdf } from "./fixtures.js";
const password = "a-strong-test-password";
const config = readConfig({
  OWNER_PASSWORD_HASH: hashPassword(password),
  APP_ORIGIN: "http://localhost:4310",
});
test("protected API, login, Origin validation and logout", async (t) => {
  const store = new Store(":memory:");
  const { app } = await buildApp(config, store);
  t.after(async () => {
    await app.close();
    store.close();
  });
  assert.equal((await app.inject({ url: "/api/health" })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/state" })).statusCode, 401);
  for (const url of ["/api/%73tate", "/%61pi/state", "/api%2fstate"]) {
    const response = await app.inject({ url });
    assert.ok(
      [401, 404].includes(response.statusCode),
      `${url}: ${response.statusCode}`,
    );
  }
  assert.equal(
    (await app.inject({ url: "/api/session?check=1" })).statusCode,
    200,
  );
  const headers = { origin: config.origin };
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/login",
        headers,
        payload: { password: "bad" },
      })
    ).statusCode,
    401,
  );
  const login = await app.inject({
    method: "POST",
    url: "/api/login",
    headers,
    payload: { password },
  });
  assert.equal(login.statusCode, 200);
  assert.match(String(login.headers["set-cookie"]), /HttpOnly/);
  const cookie = String(login.headers["set-cookie"]).split(";")[0];
  assert.equal(
    (await app.inject({ url: "/api/state", headers: { cookie } })).statusCode,
    200,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/cards",
        headers: { cookie, origin: "http://evil.test" },
        payload: { bank: "VIB", name: "Visa", last4: "1234" },
      })
    ).statusCode,
    403,
  );
  assert.equal(store.cards().length, 0);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/cards",
        headers: { cookie, ...headers },
        payload: { bank: "VIB", name: "Visa", last4: "1234" },
      })
    ).statusCode,
    200,
  );
  await app.inject({
    method: "POST",
    url: "/api/logout",
    headers: { cookie, ...headers },
  });
  assert.equal(
    (await app.inject({ url: "/api/state", headers: { cookie } })).statusCode,
    401,
  );
});
test("non-demo start requires hash; demo cannot be exposed beyond loopback", () => {
  assert.throws(() => readConfig({}), /OWNER_PASSWORD_HASH/);
  assert.throws(
    () => readConfig({ DEMO_MODE: "true", HOST: "0.0.0.0" }),
    /loopback/,
  );
  assert.equal(
    readConfig({ DEMO_MODE: "true", SMTP_HOST: "smtp.example" }).smtp,
    null,
  );
});
test("explicit public access opens the real API while keeping Origin checks and email configuration", async (t) => {
  const publicConfig = readConfig({
    PUBLIC_ACCESS: "true", HOST: "0.0.0.0", APP_ORIGIN: "https://cards.example.test",
    SMTP_HOST: "smtp.example.test", SMTP_USER: "owner", SMTP_PASSWORD: "secret",
    SMTP_FROM: "cards@example.test",
  });
  assert.equal(publicConfig.demo, false);
  assert.equal(publicConfig.seedDemoData, false);
  assert.equal(publicConfig.smtp?.host, "smtp.example.test");
  assert.throws(() => readConfig({ PUBLIC_ACCESS: "false" }), /OWNER_PASSWORD_HASH/);
  assert.throws(() => readConfig({ PUBLIC_ACCESS: "yes" }), /OWNER_PASSWORD_HASH/);
  const store = new Store(":memory:");
  const { app } = await buildApp(publicConfig, store);
  t.after(async () => { await app.close(); store.close(); });
  assert.deepEqual((await app.inject({url: "/api/session"})).json(), {
    authenticated: true, demo: false, publicAccess: true,
  });
  assert.equal((await app.inject({url: "/api/state"})).statusCode, 200);
  const payload = { bank: "Test Bank", name: "Public card", last4: "1234" };
  assert.equal((await app.inject({method: "POST", url: "/api/cards", headers: {origin: "https://wrong.test"}, payload})).statusCode, 403);
  assert.equal(store.cards().length, 0);
  assert.equal((await app.inject({method: "POST", url: "/api/cards", headers: {origin: publicConfig.origin}, payload})).statusCode, 200);
  const state = (await app.inject({url: "/api/state"})).json();
  assert.equal(state.cards.length, 1);
  assert.equal(state.demo, false);
  assert.equal(state.integration.smtp, true);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM sessions").get()?.n, 0);
});
test("multipart PDF import creates a review draft and no financial obligation", async (t) => {
  const store = new Store(":memory:");
  const demo = readConfig({ DEMO_MODE: "true" });
  const { app } = await buildApp(demo, store);
  t.after(async () => {
    await app.close();
    store.close();
  });
  const payload = Buffer.concat([
    Buffer.from(
      '--boundary\r\nContent-Disposition: form-data; name="password"\r\n\r\n\r\n--boundary\r\nContent-Disposition: form-data; name="file"; filename="statement.pdf"\r\nContent-Type: application/pdf\r\n\r\n',
    ),
    statementPdf(),
    Buffer.from("\r\n--boundary--\r\n"),
  ]);
  const response = await app.inject({
    method: "POST",
    url: "/api/import/file",
    headers: {
      origin: demo.origin,
      "content-type": "multipart/form-data; boundary=boundary",
    },
    payload,
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(store.drafts()[0].candidate.amount, 1_250_000);
  assert.equal(store.statements().length, 0);
});
test("invalid upload and disabled integration return actionable errors without changes", async (t) => {
  const store = new Store(":memory:");
  const demo = readConfig({ DEMO_MODE: "true" });
  const { app } = await buildApp(demo, store);
  t.after(async () => {
    await app.close();
    store.close();
  });
  const headers = { origin: demo.origin };
  const result = await app.inject({
    method: "POST",
    url: "/api/import/text",
    headers,
    payload: { text: "" },
  });
  assert.equal(result.statusCode, 400);
  assert.equal(store.drafts().length, 0);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/mailbox/sync",
        headers,
        payload: {},
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/reminders/run",
        headers,
        payload: {},
      })
    ).statusCode,
    400,
  );
});


test("reflected card text stays a JSON response", async t => {
  const store = new Store(":memory:"); const demo = readConfig({ DEMO_MODE: "true" });
  const { app } = await buildApp(demo, store);
  t.after(async () => { await app.close(); store.close(); });
  const name = "<img src=x onerror=alert(1)>";
  const response = await app.inject({ method: "POST", url: "/api/cards", headers: { origin: demo.origin }, payload: { bank: "Test Bank", name, last4: "1234" } });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers["content-type"]!, /^application\/json/);
  assert.equal(response.json().name, name);
  const prefs = await app.inject({ method: "PUT", url: "/api/preferences", headers: { origin: demo.origin }, payload: { recipient: "owner@example.test", remindersEnabled: false } });
  assert.match(prefs.headers["content-type"]!, /^application\/json/);
});
