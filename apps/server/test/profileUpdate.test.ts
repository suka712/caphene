import assert from "node:assert/strict";
import { test } from "node:test";
import { startTestServer } from "./harness.js";

const { sql, createUser, createUserWithProfile, request } =
  await startTestServer();

test("an edit can't move the profile to someone else or change its id", async () => {
  const user = await createUserWithProfile();
  const other = await createUser();
  const before = await request(user, "GET", "/profile");

  const res = await request(user, "PUT", "/profile", {
    bio: "hello",
    userId: other,
    id: 999_999,
    createdAt: "2020-01-01T00:00:00Z",
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.bio, "hello");
  for (const field of ["id", "userId", "createdAt"]) {
    assert.equal(res.body[field], before.body[field], field);
  }

  const { rows } = await sql.query("SELECT 1 FROM profiles WHERE user_id = $1", [
    other,
  ]);
  assert.equal(rows.length, 0);
});

for (const body of [{}, { userId: 1 }]) {
  test(`an edit with nothing to change is a 400: ${JSON.stringify(body)}`, async () => {
    const user = await createUserWithProfile();
    const res = await request(user, "PUT", "/profile", body);
    assert.equal(res.status, 400);
  });
}

test("each editable field is saved", async () => {
  const user = await createUserWithProfile();
  const edits = {
    displayName: "New name",
    gender: "female",
    birthday: "2004-02-29",
    year: "year-3",
    major: "korean",
    bio: "New bio",
    photoUrl: "https://example.com/a.png",
    isPublic: false,
    notificationsEnabled: false,
    goals: ["skill-exchange"],
    vibes: ["Night owl"],
    interests: ["Research"],
  };
  await request(user, "PUT", "/profile", edits);
  const { body } = await request(user, "GET", "/profile");
  for (const [field, value] of Object.entries(edits)) {
    assert.deepEqual(body[field], value, field);
  }
});
