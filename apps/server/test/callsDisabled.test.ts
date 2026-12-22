import assert from "node:assert/strict";
import { test } from "node:test";

// A value in apps/server/.env must not switch calls on here.
process.env.LIVEKIT_URL = "";
const { startTestServer } = await import("./harness.js");
const { createUserWithProfile, request } = await startTestServer();

test("without LiveKit settings, calls are off", async () => {
  const user = await createUserWithProfile();
  const { body } = await request(user, "POST", "/classes", {
    name: "Quiet class",
    subject: "TEST",
    isPublic: true,
  });
  assert.deepEqual((await request(user, "GET", "/calls")).body, {
    enabled: false,
  });
  const path = `/calls/class/${body.id}`;
  assert.equal((await request(user, "POST", path)).status, 404);
  assert.equal((await request(user, "GET", path)).status, 404);
});
