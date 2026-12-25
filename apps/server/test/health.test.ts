import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { startTestServer } from "./harness.js";

const { request } = await startTestServer();
const { db } = await import("../src/db/db.js");

const status = async (path: string) => (await request(0, "GET", path)).status;

test("ready follows the database, health doesn't", async () => {
  assert.equal(await status("/health"), 200);
  assert.equal(await status("/health/ready"), 200);

  const execute = mock.method(db, "execute", () =>
    Promise.reject(new Error("connection refused")),
  );
  assert.equal(await status("/health"), 200);
  assert.equal(await status("/health/ready"), 503);

  // A database that never answers counts as down too.
  execute.mock.mockImplementation((() => new Promise(() => {})) as never);
  assert.equal(await status("/health/ready"), 503);

  execute.mock.restore();
  assert.equal(await status("/health/ready"), 200);
});
