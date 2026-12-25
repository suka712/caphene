import assert from "node:assert/strict";
import { test } from "node:test";
import { startTestServer } from "./harness.js";

const { request } = await startTestServer();

const signUp = async (email: unknown) =>
  (await request(0, "POST", "/email-collection", { email })).status;

test("signing up twice is told apart from a failure", async () => {
  assert.equal(await signUp("someone@example.com"), 201);
  assert.equal(await signUp("someone@example.com"), 409);
  for (const bad of [undefined, "", 5, { a: 1 }]) {
    assert.equal(await signUp(bad), 400);
  }
});
