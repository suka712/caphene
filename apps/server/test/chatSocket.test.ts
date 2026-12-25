import assert from "node:assert/strict";
import { test } from "node:test";
import { SocketEvents } from "@caphne/shared/socket-events";
import type { Socket } from "socket.io-client";
import { startTestServer } from "./harness.js";

const { sql, createUserWithProfile, request, connect } = await startTestServer();

const next = (socket: Socket, event: string) =>
  new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

const newMatch = async () => {
  const [a, b] = [await createUserWithProfile(), await createUserWithProfile()];
  const { rows } = await sql.query(
    "INSERT INTO matches (user_id, matched_user_id) VALUES ($1, $2) RETURNING id",
    [a, b],
  );
  return { a, b, matchId: rows[0].id as number };
};

// Resolves once the server has put the socket in the match's room.
const joinRoom = (socket: Socket, matchId: number) =>
  socket.timeout(2000).emitWithAck(SocketEvents.USER_JOINS_MATCH_ROOM, matchId);

const say = async (socket: Socket, matchId: number, content: string) => {
  const arrived = next(socket, SocketEvents.MATCH_ROOM_HAS_NEW_MESSAGE);
  socket.emit(SocketEvents.USER_SENDS_MESSAGE, { matchId, content });
  return arrived;
};

test("a malformed chat event only bothers whoever sent it", async () => {
  const { a, b, matchId } = await newMatch();
  const [sender, other] = [await connect(a), await connect(b)];
  await joinRoom(other, matchId);

  for (const bad of [1.5, -1, 0, 1e12, "x", null, {}]) {
    const refused = next(sender, SocketEvents.ERROR);
    sender.emit(SocketEvents.USER_SENDS_MESSAGE, { matchId: bad, content: "hi" });
    await refused;
    const notJoined = next(sender, SocketEvents.ERROR);
    sender.emit(SocketEvents.USER_JOINS_MATCH_ROOM, bad);
    await notJoined;
    sender.emit(SocketEvents.USER_MARKS_READ, bad);
    sender.emit(SocketEvents.USER_LEAVES_MATCH_ROOM, bad);
  }
  for (const bad of [undefined, null, 5, { matchId, content: 5 }]) {
    const refused = next(sender, SocketEvents.ERROR);
    sender.emit(SocketEvents.USER_SENDS_MESSAGE, bad);
    await refused;
  }

  assert.equal((await say(other, matchId, "still here")).content, "still here");
});

test("a database error during chat is answered, not fatal", async () => {
  const { a, matchId } = await newMatch();
  const socket = await connect(a);
  await joinRoom(socket, matchId);

  await sql.query("ALTER TABLE messages RENAME TO messages_away");
  try {
    const failed = next(socket, SocketEvents.ERROR);
    socket.emit(SocketEvents.USER_SENDS_MESSAGE, { matchId, content: "lost" });
    await failed;
    const notRead = next(socket, SocketEvents.ERROR);
    socket.emit(SocketEvents.USER_MARKS_READ, matchId);
    await notRead;
  } finally {
    await sql.query("ALTER TABLE messages_away RENAME TO messages");
  }

  assert.equal((await say(socket, matchId, "back")).content, "back");
});

test("losing idle database connections doesn't stop the server", async () => {
  const { a } = await newMatch();
  assert.equal((await request(a, "GET", "/matches")).status, 200);

  await sql.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid()`,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal((await request(a, "GET", "/matches")).status, 200);
  // The test runner catches what would have ended the real server.
  const { db } = await import("../src/db/db.js");
  assert.ok(db.$client.listenerCount("error") > 0);
});

test("strangers can't join, read or load a chat", async () => {
  const { matchId } = await newMatch();
  const stranger = await createUserWithProfile();
  const socket = await connect(stranger);

  const refused = next(socket, SocketEvents.ERROR);
  socket.emit(SocketEvents.USER_JOINS_MATCH_ROOM, matchId);
  await refused;

  assert.equal((await request(stranger, "GET", `/matches/${matchId}`)).status, 404);
  assert.equal(
    (await request(stranger, "GET", `/chat/${matchId}/messages`)).status,
    403,
  );
});

test("a made-up chat id is an answer, not a server error", async () => {
  const user = await createUserWithProfile();
  for (const id of ["1.5", "-1", "99999999999", "x"]) {
    assert.equal((await request(user, "GET", `/chat/${id}/messages`)).status, 400);
    assert.equal((await request(user, "GET", `/matches/${id}`)).status, 404);
    assert.equal((await request(user, "POST", `/matches/${id}`)).status, 400);
  }
  const { matchId, a } = await newMatch();
  const odd = await request(a, "GET", `/chat/${matchId}/messages?before=1.5&limit=-3`);
  assert.equal(odd.status, 200);
});

test("the matches list counts only what you haven't read", async () => {
  const { a, b, matchId } = await newMatch();
  const third = await createUserWithProfile();
  await sql.query(
    "INSERT INTO matches (user_id, matched_user_id) VALUES ($1, $2)",
    [third, a],
  );
  const [mine, theirs] = [await connect(a), await connect(b)];
  await joinRoom(mine, matchId);
  await joinRoom(theirs, matchId);
  await say(theirs, matchId, "one");
  await say(theirs, matchId, "two");
  await say(mine, matchId, "reply");

  const list = async (user: number) =>
    (await request(user, "GET", "/matches")).body.matches;
  const [newest, quiet] = await list(a);
  assert.equal(newest.matchId, matchId);
  assert.equal(newest.displayName, `User ${b}`);
  assert.equal(newest.unreadCount, 2);
  assert.equal(newest.isOnline, true);
  assert.equal("matchedUserId" in newest, false);
  assert.equal(quiet.displayName, `User ${third}`);
  assert.equal(quiet.unreadCount, 0);
  assert.equal(quiet.isOnline, false);
  assert.equal((await list(b))[0].unreadCount, 1);

  const one = await request(a, "GET", `/matches/${matchId}`);
  assert.deepEqual(one.body.match, newest);
  assert.equal((await request(a, "GET", "/matches/count")).body.matchCount, 2);

  const read = next(theirs, SocketEvents.MESSAGES_ARE_READ);
  mine.emit(SocketEvents.USER_MARKS_READ, matchId);
  assert.deepEqual(await read, { matchId });
  assert.equal((await list(a))[0].unreadCount, 0);
});
