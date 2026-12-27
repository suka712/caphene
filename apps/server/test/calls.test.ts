import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";
import jwt from "jsonwebtoken";
import { SocketEvents } from "@caphne/shared/socket-events";

// Stands in for LiveKit's room API.
let inRoom: Record<string, { identity: string; name: string }[]> = {};
let isBroken = false;
const removed: string[] = [];
const livekit = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const claims = jwt.verify(
    req.headers.authorization!.replace("Bearer ", ""),
    "livekit-secret",
    { issuer: "livekit-key" },
  ) as any;
  const allowed = claims.video.roomAdmin && claims.video.room === body.room;
  if (isBroken || !allowed) return res.writeHead(500).end("{}");
  if (req.url!.endsWith("/RemoveParticipant")) {
    removed.push(`${body.room}:${body.identity}`);
    return res.end("{}");
  }
  if (!inRoom[body.room]) return res.writeHead(404).end("{}");
  res.end(JSON.stringify({ participants: inRoom[body.room] }));
}).listen(0);
await new Promise((resolve) => livekit.once("listening", resolve));
after(() => {
  livekit.closeAllConnections();
  livekit.close();
});

Object.assign(process.env, {
  LIVEKIT_URL: `ws://127.0.0.1:${(livekit.address() as AddressInfo).port}`,
  LIVEKIT_API_KEY: "livekit-key",
  LIVEKIT_API_SECRET: "livekit-secret",
});

const { startTestServer } = await import("./harness.js");
const { sql, createUser, createUserWithProfile, request, connect } =
  await startTestServer();

beforeEach(() => {
  inRoom = {};
  isBroken = false;
});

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

  await request(owner, "POST", `/calls/class/${id}`);
  await request(owner, "POST", `/calls/class/${id}`);
  inRoom[`class-${id}`] = [{ identity: String(owner), name: "Owner" }];
  await request(member, "POST", `/calls/class/${id}`);
  await new Promise((resolve) => setTimeout(resolve, 150));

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
  assert.deepEqual(await rang, {
    kind: "match",
    id: rows[0].id,
    caller: `User ${b}`,
    className: null,
  });
});

test("shows who is in the call, and stops at the limit", async () => {
  const { owner, member, id } = await newClass();
  const path = `/calls/class/${id}`;
  assert.deepEqual((await request(member, "GET", path)).body, { people: [] });

  inRoom[`class-${id}`] = Array.from({ length: 12 }, (_, i) => ({
    identity: String(i ? 100_000 + i : owner),
    name: `P${i}`,
  }));
  const { body } = await request(member, "GET", path);
  assert.equal(body.people.length, 12);
  assert.deepEqual(body.people[0], { userId: owner, name: "P0" });
  assert.equal((await request(member, "POST", path)).status, 409);
  // Someone already in it may reconnect.
  assert.equal((await request(owner, "POST", path)).status, 200);
});

test("LiveKit being down is explained", async () => {
  const { member, id } = await newClass();
  isBroken = true;
  const res = await request(member, "POST", `/calls/class/${id}`);
  assert.equal(res.status, 502);
  assert.match(res.body.message, /Calls aren't working/);
});

test("losing access to a class ends your call", async () => {
  const { owner, member, id } = await newClass();
  await request(owner, "DELETE", `/classes/${id}/members/${member}`);
  await request(owner, "POST", `/classes/${id}/leave`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(removed, [`class-${id}:${member}`, `class-${id}:${owner}`]);
});
