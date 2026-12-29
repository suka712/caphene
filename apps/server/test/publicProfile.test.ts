import assert from "node:assert/strict";
import { test } from "node:test";
import { startTestServer } from "./harness.js";

const { createUserWithProfile, request, sql } = await startTestServer();
const { ageOn } = await import("../src/features/profile/publicProfile.js");

const today = new Date();
const year = today.getUTCFullYear() - 20;
// 1 January has always passed (or is today), so this person is exactly 20.
const birthday = `${year}-01-01`;

const PUBLIC_FIELDS = [
  "age",
  "bio",
  "displayName",
  "gender",
  "goals",
  "id",
  "interests",
  "major",
  "photoUrl",
  "userId",
  "vibes",
  "year",
];

for (const path of ["/discover", "/swipes"]) {
  test(`GET ${path} returns an age, never a birthday`, async () => {
    const me = await createUserWithProfile({ birthday: "1999-12-31" });
    const them = await createUserWithProfile({ birthday });

    const res = await request(me, "GET", path);

    assert.equal(res.status, 200);
    const profile = res.body.profiles.find(
      (p: { userId: number }) => p.userId === them,
    );
    assert.equal(profile.age, 20);
    assert.deepEqual(Object.keys(profile).sort(), PUBLIC_FIELDS);
    assert.ok(!res.text.includes(birthday));
    assert.ok(!res.text.includes("birthday"));
  });
}

test("other responses about other people carry no birthday", async () => {
  const me = await createUserWithProfile();
  const them = await createUserWithProfile({ birthday });

  const match = await request(me, "POST", `/matches/${them}`);
  const list = await request(me, "GET", "/matches");

  assert.equal(list.body.matches.length, 1);
  for (const res of [match, list]) assert.ok(!res.text.includes("birthday"));
});

test("you still get your own full birthday", async () => {
  const me = await createUserWithProfile({ birthday });
  const res = await request(me, "GET", "/profile");
  assert.equal(res.body.birthday, birthday);
});

test("Discover paging still works", async () => {
  const me = await createUserWithProfile();
  for (let i = 0; i < 12; i++) await createUserWithProfile();

  const first = await request(me, "GET", "/discover");
  assert.equal(first.body.profiles.length, 10);

  const { updatedAt, id } = first.body.nextCursor;
  const second = await request(
    me,
    "GET",
    `/discover?updatedAt=${encodeURIComponent(updatedAt)}&id=${id}`,
  );
  assert.ok(second.body.profiles.length > 0);

  const ids = [...first.body.profiles, ...second.body.profiles].map(
    (p: { id: number }) => p.id,
  );
  assert.equal(new Set(ids).size, ids.length);
});

test("Discover shows everyone once, also when saved at the same moment", async () => {
  const me = await createUserWithProfile();
  const others: number[] = [];
  for (let i = 0; i < 24; i++) others.push(await createUserWithProfile());
  // A third share one time, a third are microseconds apart, the rest are older.
  await sql.query(
    `UPDATE profiles SET is_public = user_id = ANY($1), updated_at = CASE user_id % 3
       WHEN 0 THEN timestamptz '2030-01-01 10:00:00.123456Z'
       WHEN 1 THEN timestamptz '2030-01-01 10:00:00.123Z' + user_id * interval '1 microsecond'
       ELSE timestamptz '2029-01-01Z' + user_id * interval '1 minute' END`,
    [others],
  );

  const seen: number[] = [];
  let query = "";
  do {
    const { body } = await request(me, "GET", `/discover${query}`);
    seen.push(...body.profiles.map((p: { userId: number }) => p.userId));
    query = body.nextCursor && `?${new URLSearchParams(body.nextCursor)}`;
  } while (query && seen.length < 100);

  assert.equal(seen.length, 24);
  assert.deepEqual(seen.toSorted((a, b) => a - b), others);
});

test("Discover refuses a cursor that makes no sense", async () => {
  const me = await createUserWithProfile();
  for (const query of ["updatedAt=soon&id=1", "updatedAt=2026-01-01T00:00:00.000Z", "id=5", "updatedAt=2026-01-01T00:00:00.000Z&id=x"]) {
    assert.equal((await request(me, "GET", `/discover?${query}`)).status, 400, query);
  }
  // What the page sent before cursors had microseconds.
  assert.equal((await request(me, "GET", "/discover?updatedAt=2026-01-01T00:00:00.000Z&id=5")).status, 200);
});

test("age changes on the birthday itself", () => {
  assert.equal(ageOn("2005-06-15", new Date("2026-06-14T12:00Z")), 20);
  assert.equal(ageOn("2005-06-15", new Date("2026-06-15T12:00Z")), 21);
  assert.equal(ageOn("2004-02-29", new Date("2026-02-28T12:00Z")), 21);
  assert.equal(ageOn("2004-02-29", new Date("2026-03-01T12:00Z")), 22);
});

test("age is unknown without a usable birthday", () => {
  const now = new Date("2026-06-15T12:00Z");
  assert.equal(ageOn(null, now), null);
  assert.equal(ageOn("2030-01-01", now), null);
});
