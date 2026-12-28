import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import { SocketEvents } from "@caphne/shared/socket-events";

Object.assign(process.env, {
  LIVEKIT_URL: "wss://livekit.example",
  LIVEKIT_API_KEY: "livekit-key",
  LIVEKIT_API_SECRET: "livekit-secret",
});

const { startTestServer } = await import("./harness.js");
const { base, sql, createUser, createUserWithProfile, request, connect } =
  await startTestServer();

const sign = (claims: object, secret = "livekit-secret") =>
  jwt.sign(claims, secret, { issuer: "livekit-key", expiresIn: "5m" });

// Reports to the server the way LiveKit does. Returns the status.
const report = async (
  body: object,
  authorization = sign({
    sha256: createHash("sha256").update(JSON.stringify(body)).digest("base64"),
  }),
) => {
  const res = await fetch(`${base}/calls/livekit`, {
    method: "POST",
    headers: { "content-type": "application/webhook+json", authorization },
    body: JSON.stringify(body),
  });
  return res.status;
};

const joined = (room: string, userId: number, sid = `PA_${userId}`) => ({
  event: "participant_joined",
  room: { name: room },
  participant: { sid, identity: String(userId), name: `User ${userId}` },
});
const left = (room: string, userId: number, sid = `PA_${userId}`) => ({
  ...joined(room, userId, sid),
  event: "participant_left",
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const newClass = async () => {
  const owner = await createUserWithProfile();
  const { body } = await request(owner, "POST", "/classes", {
    name: "Calling class",
    subject: "TEST",
    isPublic: true,
  });
  const member = await createUserWithProfile();
  await request(member, "POST", `/classes/${body.id}/join`);
  return { owner, member, id: body.id as number };
};

test("a member gets a token for their class's room, and nothing more", async () => {
  const { member, id } = await newClass();
  assert.deepEqual((await request(member, "GET", "/calls")).body, {
    enabled: true,
  });

  const res = await request(member, "POST", `/calls/class/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.url, process.env.LIVEKIT_URL);
  const claims = jwt.verify(res.body.token, "livekit-secret") as any;
  assert.equal(claims.iss, "livekit-key");
  assert.equal(claims.sub, String(member));
  assert.equal(claims.name, `User ${member}`);
  assert.ok(claims.exp - claims.iat <= 300);
  assert.deepEqual(claims.video, {
    room: `class-${id}`,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  });
  assert.deepEqual(claims.roomConfig, { maxParticipants: 12 });
});

test("a member with just a name can join the call", async () => {
  const { id } = await newClass();
  const friend = await createUser();
  await request(friend, "PUT", "/profile/name", { displayName: "Linh" });
  await request(friend, "POST", `/classes/${id}/join`);

  const res = await request(friend, "POST", `/calls/class/${id}`);
  assert.equal(res.status, 200);
  const claims = jwt.verify(res.body.token, "livekit-secret") as any;
  assert.equal(claims.name, "Linh");
});

test("outsiders can't join or look into a call", async () => {
  const { owner, id } = await newClass();
  const outsider = await createUserWithProfile();
  const { rows } = await sql.query(
    "INSERT INTO matches (user_id, matched_user_id) VALUES ($1, $2) RETURNING id",
    [owner, await createUserWithProfile()],
  );
  for (const path of [
    `class/${id}`,
    `match/${rows[0].id}`,
    "class/0",
    "class/99999999999",
    "class/x",
    `other/${id}`,
  ]) {
    for (const method of ["GET", "POST"]) {
      const res = await request(outsider, method, `/calls/${path}`);
      assert.equal(res.status, 404, `${method} ${path}`);
    }
  }
});

test("the first person in rings the others once, but not themselves", async () => {
  const { owner, member, id } = await newClass();
  const [a, b] = [await connect(owner), await connect(member)];
  const rings: string[] = [];
  let details: unknown;
  a.on(SocketEvents.CALL_STARTED, () => rings.push("owner"));
  b.on(SocketEvents.CALL_STARTED, (data) => {
    rings.push("member");
    details = data;
  });
  const room = `class-${id}`;

  // Asking to join isn't being in the call: LiveKit may still turn them away.
  await request(owner, "POST", `/calls/class/${id}`);
  await wait(100);
  assert.deepEqual(rings, []);

  await report(joined(room, owner));
  await report(joined(room, member));
  // Everyone leaves, and the first person comes straight back.
  await report(left(room, owner));
  await report(left(room, member));
  await report(joined(room, owner, "PA_again"));
  await wait(150);

  assert.deepEqual(rings, ["member"]);
  assert.deepEqual(details, {
    kind: "class",
    id,
    caller: `User ${owner}`,
    className: "Calling class",
  });
});

test("a call in a chat rings the other person", async () => {
  const [a, b] = [await createUserWithProfile(), await createUserWithProfile()];
  const { rows } = await sql.query(
    "INSERT INTO matches (user_id, matched_user_id) VALUES ($1, $2) RETURNING id",
    [a, b],
  );
  const socket = await connect(a);
  const rang = new Promise((resolve) =>
    socket.once(SocketEvents.CALL_STARTED, resolve),
  );
  const res = await request(b, "POST", `/calls/match/${rows[0].id}`);
  assert.equal(res.status, 200);
  await report(joined(`match-${rows[0].id}`, b));
  assert.deepEqual(await rang, {
    kind: "match",
    id: rows[0].id,
    caller: `User ${b}`,
    className: null,
  });
});

test("shows who is in the call, and stops at the limit", async () => {
  const { owner, member, id } = await newClass();
  const [path, room] = [`/calls/class/${id}`, `class-${id}`];
  const people = async () => (await request(member, "GET", path)).body.people;
  assert.deepEqual(await people(), []);

  await report(joined(room, owner));
  assert.deepEqual(await people(), [{ userId: owner, name: `User ${owner}` }]);
  for (let i = 1; i < 12; i++) await report(joined(room, 100_000 + i));
  assert.equal((await people()).length, 12);
  assert.equal((await request(member, "POST", path)).status, 409);
  // Someone already in it may reconnect.
  assert.equal((await request(owner, "POST", path)).status, 200);

  await report(left(room, 100_001));
  assert.equal((await request(member, "POST", path)).status, 200);
  await report({ event: "room_finished", room: { name: room } });
  assert.deepEqual(await people(), []);
});

test("rejoining from another tab counts as one person", async () => {
  const { owner, id } = await newClass();
  const room = `class-${id}`;
  const count = async () =>
    (await request(owner, "GET", `/calls/class/${id}`)).body.people.length;

  await report(joined(room, owner, "PA_old"));
  await report(joined(room, owner, "PA_new"));
  assert.equal(await count(), 1);
  await report(left(room, owner, "PA_old"));
  assert.equal(await count(), 1);
  await report(left(room, owner, "PA_new"));
  assert.equal(await count(), 0);
});

test("only LiveKit can report who is in a call", async () => {
  const { owner, id } = await newClass();
  const event = joined(`class-${id}`, owner);
  const sha256 = createHash("sha256")
    .update(JSON.stringify(event))
    .digest("base64");
  const { body } = await request(owner, "POST", `/calls/class/${id}`);

  for (const [why, authorization] of [
    ["nothing", ""],
    ["another secret", sign({ sha256 }, "guess")],
    ["another body", sign({ sha256: "something else" })],
    ["a token for joining calls", body.token],
  ]) {
    assert.equal(await report(event, authorization), 401, why);
  }
  const asJson = await fetch(`${base}/calls/livekit`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: sign({ sha256 }),
    },
    body: JSON.stringify(event),
  });
  assert.equal(asJson.status, 401);
  const call = await request(owner, "GET", `/calls/class/${id}`);
  assert.deepEqual(call.body, { people: [] });

  // LiveKit's own test event is about a room that isn't ours.
  assert.equal(await report(joined("test-room", 1)), 200);
});

test("losing access to a class reaches your open call", async () => {
  const { owner, member, id } = await newClass();
  for (const [person, act] of [
    [
      member,
      () => request(owner, "DELETE", `/classes/${id}/members/${member}`),
    ],
    [owner, () => request(owner, "POST", `/classes/${id}/leave`)],
  ] as const) {
    const socket = await connect(person);
    const told = new Promise((resolve) =>
      socket.once(SocketEvents.CLASS_CHANGED, resolve),
    );
    await act();
    assert.deepEqual(await told, { classId: id });
    const call = await request(person, "GET", `/calls/class/${id}`);
    assert.equal(call.status, 404);
  }
});
