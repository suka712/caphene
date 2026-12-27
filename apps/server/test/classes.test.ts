import assert from "node:assert/strict";
import { test } from "node:test";
import { SocketEvents } from "@caphne/shared/socket-events";
import type { Socket } from "socket.io-client";
import { startTestServer } from "./harness.js";

const { sql, createUser, createUserWithProfile, request, connect } =
  await startTestServer();

const fields = {
  name: "Intro to C",
  subject: "PRF192",
  description: "Pointers and pain",
  isPublic: true,
};

const createClass = async (owner: number, overrides = {}) => {
  const res = await request(owner, "POST", "/classes", {
    ...fields,
    ...overrides,
  });
  assert.equal(res.status, 201);
  return res.body.id as number;
};

const newClass = async (overrides = {}) => {
  const owner = await createUserWithProfile();
  return { owner, id: await createClass(owner, overrides) };
};

const join = (user: number, id: number) =>
  request(user, "POST", `/classes/${id}/join`);

const inviteCode = async (member: number, id: number) =>
  (await request(member, "GET", `/classes/${id}`)).body.inviteCode as string;

const next = (socket: Socket, event: string) =>
  new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

const nothing = async (socket: Socket, event: string) => {
  let seen = false;
  socket.once(event, () => (seen = true));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(seen, false, `unexpected ${event}`);
};

test("creating a class makes you its owner and only member", async () => {
  const { owner, id } = await newClass();

  const { body: mine } = await request(owner, "GET", "/classes");
  assert.equal(mine.classes.length, 1);
  assert.equal(mine.classes[0].role, "owner");
  assert.equal(mine.classes[0].memberCount, 1);
  assert.equal(mine.classes[0].unreadCount, 0);
  assert.equal(mine.classes[0].nextSessionAt, null);

  const { body: detail } = await request(owner, "GET", `/classes/${id}`);
  assert.equal(detail.name, fields.name);
  assert.deepEqual(
    detail.members.map((m: any) => [m.userId, m.role]),
    [[owner, "owner"]],
  );
});

test("bad class details are explained, field by field", async () => {
  const user = await createUserWithProfile();
  const res = await request(user, "POST", "/classes", {
    name: "  ",
    subject: "x".repeat(41),
    isPublic: true,
  });
  assert.equal(res.status, 400);
  assert.deepEqual(Object.keys(res.body.fieldErrors).sort(), [
    "name",
    "subject",
  ]);
});

test("you need a name to create or join a class", async () => {
  const { id } = await newClass();
  const user = await createUser();
  assert.equal((await request(user, "POST", "/classes", fields)).status, 403);
  assert.equal((await join(user, id)).status, 403);
});

const createNamedUser = async (displayName: string) => {
  const user = await createUser();
  const res = await request(user, "PUT", "/profile/name", { displayName });
  assert.equal(res.status, 200);
  return user;
};

test("an invited friend gets in with just a name", async () => {
  const { owner, id } = await newClass({ isPublic: false });
  const code = await inviteCode(owner, id);
  const friend = await createNamedUser("  Linh ");
  assert.equal(
    (await request(friend, "GET", "/auth/me")).body.user.displayName,
    "Linh",
  );

  const joined = await request(friend, "POST", `/classes/invite/${code}`);
  assert.equal(joined.status, 200);
  const { body: detail } = await request(owner, "GET", `/classes/${id}`);
  assert.deepEqual(detail.members[1], {
    userId: friend,
    role: "member",
    displayName: "Linh",
    photoUrl: null,
    major: null,
    year: null,
  });

  const [a, b] = [await connect(owner), await connect(friend)];
  const live = next(a, SocketEvents.CLASS_HAS_NEW_MESSAGE);
  b.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, { classId: id, content: "hi" });
  assert.equal((await live).senderName, "Linh");
  const { body: history } = await request(
    owner,
    "GET",
    `/classes/${id}/messages`,
  );
  assert.equal(history.messages[0].senderName, "Linh");
});

test("someone with just a name is never suggested to anyone", async () => {
  const friend = await createNamedUser("Hidden");
  const someone = await createUserWithProfile();
  const { text: discover } = await request(someone, "GET", "/discover");
  assert.ok(!discover.includes("Hidden"));
  const { status, text: swipes } = await request(someone, "GET", "/swipes");
  assert.equal(status, 200);
  assert.ok(!swipes.includes("Hidden"));
  const { rows } = await sql.query(
    "SELECT 1 FROM matches WHERE $1 IN (user_id, matched_user_id)",
    [friend],
  );
  assert.equal(rows.length, 0);
});

test("the profile's name replaces the first one", async () => {
  const friend = await createNamedUser("Li");
  const { body } = await request(friend, "POST", "/classes", fields);
  const profile = await request(friend, "POST", "/profile", {
    displayName: "Linh Tran",
    gender: "other",
    year: "year-1",
    major: "japanese",
    isPublic: false,
    goals: ["study-buddy"],
    vibes: ["Chill"],
    interests: ["Thesis"],
  });
  assert.equal(profile.status, 201);
  const { body: detail } = await request(friend, "GET", `/classes/${body.id}`);
  assert.equal(detail.members[0].displayName, "Linh Tran");
  assert.equal(detail.members[0].major, "japanese");
});

for (const displayName of ["", "   ", "x".repeat(51), 5, undefined]) {
  test(`not a name: ${JSON.stringify(displayName)?.slice(0, 12)}`, async () => {
    const user = await createUser();
    const res = await request(user, "PUT", "/profile/name", { displayName });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.fieldErrors), ["displayName"]);
  });
}

test("browsing finds public classes you're not in, by name or subject", async () => {
  const { owner, id } = await newClass({ name: "Kanji 100%", subject: "JLPT" });
  const hidden = await createClass(owner, { name: "Kanji 100% secret", isPublic: false });
  const user = await createUserWithProfile();
  const browse = async (who: number, q: string) =>
    (
      await request(who, "GET", `/classes/browse?q=${encodeURIComponent(q)}`)
    ).body.classes.map((c: any) => c.id);

  assert.deepEqual(await browse(user, "kanji 100%"), [id]);
  assert.deepEqual(await browse(user, "jlpt"), [id]);
  assert.deepEqual(await browse(user, "kanji_100"), []);
  assert.deepEqual(await browse(owner, "kanji"), []);
  assert.ok(!(await browse(user, "")).includes(hidden));

  await join(user, id);
  assert.deepEqual(await browse(user, "kanji"), []);
});

test("browsing pages through everything once", async () => {
  const owners = await Promise.all(
    [1, 2].map(() => createUserWithProfile()),
  );
  const created: number[] = [];
  for (let i = 0; i < 25; i++) {
    created.push(await createClass(owners[i % 2]!, { subject: "PAGING" }));
  }
  const user = await createUserWithProfile();

  const first = await request(user, "GET", "/classes/browse?q=PAGING");
  assert.equal(first.body.classes.length, 20);
  assert.equal(first.body.hasMore, true);
  const second = await request(
    user,
    "GET",
    `/classes/browse?q=PAGING&before=${first.body.classes.at(-1).id}`,
  );
  assert.equal(second.body.hasMore, false);
  assert.deepEqual(
    [...first.body.classes, ...second.body.classes].map((c: any) => c.id),
    created.reverse(),
  );
});

test("a private class can't be joined by id, only with its code", async () => {
  const { owner, id } = await newClass({ isPublic: false });
  const user = await createUserWithProfile();

  assert.equal((await join(user, id)).status, 404);
  assert.equal((await request(user, "GET", `/classes/${id}`)).status, 404);

  const code = await inviteCode(owner, id);
  const preview = await request(user, "GET", `/classes/invite/${code}`);
  assert.equal(preview.body.name, fields.name);
  assert.equal(preview.body.isMember, false);
  assert.equal(preview.body.inviteCode, undefined);
  assert.equal(preview.body.members, undefined);

  const joined = await request(user, "POST", `/classes/invite/${code}`);
  assert.deepEqual([joined.status, joined.body.id], [200, id]);
  assert.equal((await request(user, "GET", `/classes/${id}`)).status, 200);
  assert.equal(
    (await request(user, "GET", "/classes/invite/nope")).status,
    404,
  );
});

test("joining twice keeps one membership", async () => {
  const { owner, id } = await newClass();
  const user = await createUserWithProfile();
  const results = await Promise.all([1, 2, 3].map(() => join(user, id)));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
  const { body } = await request(owner, "GET", `/classes/${id}`);
  assert.equal(body.memberCount, 2);
});

test("only one person gets the last place", async () => {
  const { id } = await newClass();
  await sql.query(
    `WITH u AS (
       INSERT INTO users (email) SELECT 'fill' || i || '@example.com' FROM generate_series(1, 98) i RETURNING id
     ) INSERT INTO class_members (class_id, user_id) SELECT $1, id FROM u`,
    [id],
  );
  const hopefuls = await Promise.all([1, 2, 3].map(() => createUserWithProfile()));
  const results = await Promise.all(hopefuls.map((u) => join(u, id)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
});

test("non-members can't read, post to, or change a class", async () => {
  const { id } = await newClass();
  const user = await createUserWithProfile();
  for (const [method, path, body] of [
    ["GET", ""],
    ["PUT", "", fields],
    ["GET", "/messages"],
    ["POST", "/leave"],
    ["POST", "/sessions", {}],
    ["DELETE", "/members/1"],
  ] as const) {
    const res = await request(user, method, `/classes/${id}${path}`, body);
    assert.equal(res.status, 404, `${method} ${path}`);
  }
  for (const bad of ["0", "-1", "abc", "99999999999"]) {
    assert.equal((await request(user, "GET", `/classes/${bad}`)).status, 404);
  }
});

test("members can't edit the class or remove people", async () => {
  const { owner, id } = await newClass();
  const user = await createUserWithProfile();
  await join(user, id);
  assert.equal((await request(user, "PUT", `/classes/${id}`, fields)).status, 403);
  assert.equal(
    (await request(user, "DELETE", `/classes/${id}/members/${owner}`)).status,
    403,
  );
});

test("the owner can edit the class", async () => {
  const { owner, id } = await newClass();
  await request(owner, "PUT", `/classes/${id}`, {
    name: " Renamed ",
    subject: "PRO192",
    isPublic: false,
  });
  const { body } = await request(owner, "GET", `/classes/${id}`);
  assert.deepEqual(
    [body.name, body.subject, body.description, body.isPublic],
    ["Renamed", "PRO192", "", false],
  );
});

test("a removed member is out for good", async () => {
  const { owner, id } = await newClass();
  const user = await createUserWithProfile();
  await join(user, id);
  const code = await inviteCode(owner, id);
  const socket = await connect(user);

  const told = next(socket, SocketEvents.CLASS_CHANGED);
  const path = `/classes/${id}/members/${user}`;
  assert.equal((await request(owner, "DELETE", path)).status, 200);
  assert.deepEqual(await told, { classId: id });
  assert.equal((await request(owner, "DELETE", path)).status, 404);

  assert.equal((await request(user, "GET", `/classes/${id}`)).status, 404);
  assert.equal((await join(user, id)).status, 403);
  assert.equal(
    (await request(user, "POST", `/classes/invite/${code}`)).status,
    403,
  );

  const ownerSocket = await connect(owner);
  const quiet = nothing(socket, SocketEvents.CLASS_HAS_NEW_MESSAGE);
  ownerSocket.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, {
    classId: id,
    content: "just us now",
  });
  await quiet;
});

test("the owner can't be removed", async () => {
  const { owner, id } = await newClass();
  const res = await request(owner, "DELETE", `/classes/${id}/members/${owner}`);
  assert.equal(res.status, 404);
});

test("ownership passes on, and an empty class disappears", async () => {
  const { owner, id } = await newClass();
  const [second, third] = [
    await createUserWithProfile(),
    await createUserWithProfile(),
  ];
  await join(second, id);
  await join(third, id);

  await request(owner, "POST", `/classes/${id}/leave`);
  const { body } = await request(third, "GET", `/classes/${id}`);
  assert.deepEqual(
    body.members.map((m: any) => [m.userId, m.role]),
    [
      [second, "owner"],
      [third, "member"],
    ],
  );

  await request(second, "POST", `/classes/${id}/leave`);
  await request(third, "POST", `/classes/${id}/leave`);
  const { rows } = await sql.query("SELECT 1 FROM classes WHERE id = $1", [id]);
  assert.equal(rows.length, 0);
});

test("messages reach members live, count as unread, and page back", async () => {
  const { owner, id } = await newClass();
  const user = await createUserWithProfile();
  const outsider = await connect(await createUserWithProfile());
  const [a, b] = [await connect(owner), await connect(user)];
  await join(user, id); // after connecting: the open socket must be moved in

  const unread = async (who: number) =>
    (await request(who, "GET", "/classes")).body.classes.find(
      (c: any) => c.id === id,
    ).unreadCount;

  const quiet = nothing(outsider, SocketEvents.CLASS_HAS_NEW_MESSAGE);
  const arrives = next(b, SocketEvents.CLASS_HAS_NEW_MESSAGE);
  a.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, { classId: id, content: " hi " });
  const message = await arrives;
  await quiet;
  assert.deepEqual(
    [message.classId, message.className, message.senderId, message.senderName, message.content],
    [id, fields.name, owner, `User ${owner}`, "hi"],
  );
  assert.deepEqual([await unread(owner), await unread(user)], [0, 1]);

  b.emit(SocketEvents.USER_MARKS_CLASS_READ, id);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await unread(user), 0);

  const second = next(a, SocketEvents.CLASS_HAS_NEW_MESSAGE);
  b.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, { classId: id, content: "yo" });
  await second;

  const page = await request(user, "GET", `/classes/${id}/messages?limit=1`);
  assert.deepEqual(page.body.messages.map((m: any) => m.content), ["yo"]);
  const older = await request(
    user,
    "GET",
    `/classes/${id}/messages?before=${page.body.messages[0].id}`,
  );
  assert.deepEqual(older.body.messages.map((m: any) => m.content), ["hi"]);

  // Someone who joins now has nothing unread.
  const late = await createUserWithProfile();
  await join(late, id);
  assert.equal(await unread(late), 0);
});

test("bad or unauthorised messages are refused", async () => {
  const { id } = await newClass();
  const socket = await connect(await createUserWithProfile());
  for (const data of [
    undefined,
    { classId: "1", content: "x" },
    { classId: id, content: "not a member" },
  ]) {
    const refused = next(socket, SocketEvents.ERROR);
    socket.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, data);
    assert.ok((await refused).message);
  }
  const { rows } = await sql.query(
    "SELECT 1 FROM class_messages WHERE class_id = $1",
    [id],
  );
  assert.equal(rows.length, 0);
});

test("study sessions: plan, list in order, cancel", async () => {
  const { owner, id } = await newClass();
  const [user, other] = [
    await createUserWithProfile(),
    await createUserWithProfile(),
  ];
  await join(user, id);
  await join(other, id);
  const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const plan = (who: number, title: string, startsAt: string) =>
    request(who, "POST", `/classes/${id}/sessions`, {
      title,
      startsAt,
      durationMinutes: 60,
    });

  const later = await plan(user, "Later", inHours(48));
  const soon = await plan(user, "Soon", inHours(1));
  assert.deepEqual([later.status, soon.status], [201, 201]);
  assert.equal((await plan(user, "Past", inHours(-1))).status, 400);
  assert.equal((await plan(user, "Far", inHours(24 * 400))).status, 400);
  assert.equal((await plan(user, "Odd", "tomorrow")).status, 400);

  // One running now is still listed; one that has ended is not.
  await sql.query(
    `INSERT INTO study_sessions (class_id, created_by, title, starts_at, duration_minutes)
     VALUES ($1, $2, 'Running', now() - interval '30 minutes', 60),
            ($1, $2, 'Ended', now() - interval '2 hours', 60)`,
    [id, user],
  );
  const titles = async () =>
    (await request(owner, "GET", `/classes/${id}`)).body.sessions.map(
      (s: any) => s.title,
    );
  assert.deepEqual(await titles(), ["Running", "Soon", "Later"]);

  const { body: mine } = await request(owner, "GET", "/classes");
  assert.ok(new Date(mine.classes[0].nextSessionAt).getTime() < Date.now());

  const cancel = (who: number, session: number) =>
    request(who, "DELETE", `/classes/${id}/sessions/${session}`);
  assert.equal((await cancel(other, soon.body.id)).status, 404);
  assert.equal((await cancel(user, soon.body.id)).status, 200);
  assert.equal((await cancel(owner, later.body.id)).status, 200);
  assert.deepEqual(await titles(), ["Running"]);
});

test("a new session is announced to the other members only", async () => {
  const { owner, id } = await newClass();
  const [member, removed] = [
    await createUserWithProfile(),
    await createUserWithProfile(),
  ];
  await join(member, id);
  await join(removed, id);
  const planner = await connect(owner);
  const told = await connect(member);
  const gone = await connect(removed);
  await request(owner, "DELETE", `/classes/${id}/members/${removed}`);

  const quiet = Promise.all([
    nothing(planner, SocketEvents.CLASS_SESSION_PLANNED),
    nothing(gone, SocketEvents.CLASS_SESSION_PLANNED),
  ]);
  const arrives = next(told, SocketEvents.CLASS_SESSION_PLANNED);
  const startsAt = new Date(Date.now() + 3600_000).toISOString();
  await request(owner, "POST", `/classes/${id}/sessions`, {
    title: " Mock exam ",
    startsAt,
    durationMinutes: 60,
  });

  assert.deepEqual(await arrives, {
    classId: id,
    className: fields.name,
    title: "Mock exam",
    startsAt,
  });
  await quiet;
});

test("many requests at once can't get past the limits", async () => {
  const owner = await createUserWithProfile();
  const classes = await Promise.all(
    Array.from({ length: 40 }, () => request(owner, "POST", "/classes", fields)),
  );
  const made = classes.filter((res) => res.status === 201);
  assert.equal(made.length, 20);

  const startsAt = new Date(Date.now() + 86_400_000).toISOString();
  const sessions = await Promise.all(
    Array.from({ length: 40 }, () =>
      request(owner, "POST", `/classes/${made[0]!.body.id}/sessions`, {
        title: "Review",
        startsAt,
        durationMinutes: 60,
      }),
    ),
  );
  assert.equal(sessions.filter((res) => res.status === 201).length, 20);
});
