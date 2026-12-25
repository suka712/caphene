import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import jwt from "jsonwebtoken";

Object.assign(process.env, {
  DATABASE_URL: "postgresql://unused",
  REDIS_URL: "redis://unused",
  PORT: "0",
  CLIENT_URL: "http://localhost:3000",
  SERVER_URL: "http://localhost:7070",
  JWT_SECRET: "test-secret",
  GOOGLE_CLIENT_ID: "test",
  GOOGLE_CLIENT_SECRET: "test",
  GITHUB_CLIENT_ID: "test",
  GITHUB_CLIENT_SECRET: "test",
  NODE_ENV: "test",
});
const { default: express } = await import("express");
const { default: cookieParser } = await import("cookie-parser");
const { authLimiter } = await import("../src/middleware/rateLimit.js");

const app = express();
app.set("trust proxy", 1);
app.use(cookieParser(), authLimiter, (_req, res) => {
  res.end("ok");
});
const server = app.listen(0);
await new Promise((resolve) => server.once("listening", resolve));
after(() => server.close());

const LIMIT = 200;
const hit = async (ip: string, token?: string) => {
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    {
      headers: {
        "x-forwarded-for": ip,
        ...(token ? { cookie: `token=${token}` } : {}),
      },
    },
  );
  return res.status;
};
const use = async (times: number, ip: string, token?: string) => {
  let last = 0;
  for (let i = 0; i < times; i++) last = await hit(ip, token);
  return last;
};
const signIn = (userId: number, secret = "test-secret") =>
  jwt.sign({ userId }, secret);

test("people on the same network don't use up each other's limit", async () => {
  assert.equal(await use(LIMIT, "10.0.0.1", signIn(1)), 200);
  assert.equal(await hit("10.0.0.1", signIn(1)), 429);
  assert.equal(await hit("10.0.0.1", signIn(2)), 200);
  assert.equal(await hit("10.0.0.1"), 200);
});

test("changing networks doesn't reset your limit", async () => {
  assert.equal(await use(LIMIT, "10.0.0.2", signIn(3)), 200);
  assert.equal(await hit("10.0.0.3", signIn(3)), 429);
});

test("signed-out requests are counted by network, forged tokens included", async () => {
  for (let i = 0; i < LIMIT; i++) await hit("10.0.0.4", signIn(100 + i, "forged"));
  assert.equal(await hit("10.0.0.4", signIn(999, "forged")), 429);
  assert.equal(await hit("10.0.0.4"), 429);
  assert.equal(await hit("10.0.0.5"), 200);
});
