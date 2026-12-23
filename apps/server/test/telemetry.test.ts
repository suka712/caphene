// Starts the real server with telemetry on, and checks what comes out of it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { applyMigrations, createTestDatabase } from "./harness.js";

const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
};

let traces = "";
const collector = createServer(async (req, res) => {
  for await (const chunk of req) traces += chunk;
  res.setHeader("content-type", "application/json").end("{}");
}).listen(0, "127.0.0.1");
await once(collector, "listening");

const database = await createTestDatabase();
await applyMigrations(database.client);
const port = await freePort();
const metricsPort = await freePort();

const app = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
  env: {
    ...process.env,
    PORT: String(port),
    METRICS_PORT: String(metricsPort),
    OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${(collector.address() as AddressInfo).port}`,
    DATABASE_URL: database.url,
    REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15",
    CLIENT_URL: "http://localhost:3000",
    SERVER_URL: "http://localhost:7070",
    JWT_SECRET: "test-secret",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
    NODE_ENV: "test",
  },
  stdio: ["ignore", "pipe", "inherit"],
});

after(async () => {
  app.kill("SIGKILL");
  collector.closeAllConnections();
  collector.close();
  await database.drop();
});

for await (const line of app.stdout) {
  if (String(line).includes("Server running")) break;
}

const get = (path: string, init?: RequestInit) =>
  fetch(`http://127.0.0.1:${port}${path}`, init);

test("metrics count requests by route, and traces hold nothing private", async () => {
  await get("/health");
  await get("/discover?search=private-search", {
    headers: { "user-agent": "private-browser" },
  });
  await get("/nothing/private-path");
  // The second one fails in the database, whose error quotes the address.
  for (let i = 0; i < 2; i++) {
    await get("/email-collection", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "private-mail@example.com" }),
    });
  }

  const metrics = await (
    await fetch(`http://127.0.0.1:${metricsPort}/metrics`)
  ).text();
  assert.match(
    metrics,
    /http_server_request_duration_count\{[^}]*http_route="\/email-collection",http_response_status_code="201"\} 1/,
  );
  assert.match(metrics, /system_filesystem_usage\{state="free"/);
  assert.match(metrics, /caphene_users_online/);
  assert.doesNotMatch(metrics, /private|health/);

  // Stopping the server sends the traces it still holds.
  app.kill("SIGTERM");
  await once(app, "exit");
  assert.equal(app.signalCode, "SIGTERM");

  assert.match(traces, /"POST \/email-collection"/);
  assert.match(traces, /insert into \\"email_collection\\"/);
  assert.doesNotMatch(traces, /private|127\.0\.0\.1:|health/);
});
