// Runs the real routers against a throwaway Postgres database and Redis.
//
//   TEST_DATABASE_URL  a server where the user may CREATE DATABASE (required)
//   TEST_REDIS_URL     defaults to redis://localhost:6379/15 - this DB is FLUSHED
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { after } from "node:test";
import { Client } from "pg";
import { io as connectSocket, type Socket } from "socket.io-client";

const migrationsDir = new URL("../src/db/migrations/", import.meta.url);

const migrationTags = (
  JSON.parse(
    readFileSync(new URL("meta/_journal.json", migrationsDir), "utf8"),
  ) as { entries: { tag: string }[] }
).entries.map((e) => e.tag);

// Applies migrations [from, to) by journal index.
export const applyMigrations = async (
  client: Client,
  from = 0,
  to = migrationTags.length,
) => {
  for (const tag of migrationTags.slice(from, to)) {
    const file = readFileSync(new URL(`${tag}.sql`, migrationsDir), "utf8");
    await client.query("BEGIN");
    for (const statement of file.split("--> statement-breakpoint")) {
      if (statement.trim()) await client.query(statement);
    }
    await client.query("COMMIT");
  }
};

// Creates an empty database and drops it once the test file finishes.
export const createTestDatabase = async () => {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Set TEST_DATABASE_URL to run server tests");

  const name = `caphne_test_${randomBytes(6).toString("hex")}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const client = new Client({ connectionString: url.toString() });
  await client.connect();

  const drop = async () => {
    await client.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  };

  return { client, url: url.toString(), drop };
};

export const startTestServer = async () => {
  const database = await createTestDatabase();
  await applyMigrations(database.client);

  // Set before importing anything from src: env.ts and db.ts read these on load.
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15",
    PORT: "0",
    CLIENT_URL: "http://localhost:3000",
    SERVER_URL: "http://localhost:7070",
    JWT_SECRET: "test-secret",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
    NODE_ENV: "test",
  });

  const { default: express } = await import("express");
  const { default: cookieParser } = await import("cookie-parser");
  const { db } = await import("../src/db/db.js");
  const { redis } = await import("../src/db/redis.js");
  const { signToken } = await import("../src/features/auth/jwt.service.js");
  const { authRouter } = await import("../src/features/auth/auth.routes.js");
  const { profileRouter } = await import(
    "../src/features/profile/profile.routes.js"
  );
  const { matchesRouter } = await import(
    "../src/features/matches/matches.routes.js"
  );
  const { discoverRouter } = await import(
    "../src/features/discover/discover.routes.js"
  );
  const { swipesRouter } = await import(
    "../src/features/swipes/swipes.routes.js"
  );
  const { classesRouter } = await import(
    "../src/features/classes/classes.routes.js"
  );
  const { callEventsRouter, callsRouter } = await import(
    "../src/features/calls/calls.routes.js"
  );
  const { chatRouter } = await import("../src/features/chat/chat.routes.js");
  const { healthRouter } = await import(
    "../src/features/health/health.routes.js"
  );
  const { emailRouter } = await import("../src/features/email/email.routes.js");
  const { setupSocketIO } = await import("../src/features/chat/socket.js");

  await redis.flushDb();

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/health", healthRouter);
  app.use("/calls/livekit", callEventsRouter);
  app.use("/auth", authRouter);
  app.use("/profile", profileRouter);
  app.use("/matches", matchesRouter);
  app.use("/chat", chatRouter);
  app.use("/email-collection", emailRouter);
  app.use("/discover", discoverRouter);
  app.use("/swipes", swipesRouter);
  app.use("/classes", classesRouter);
  app.use("/calls", callsRouter);

  const server = app.listen(0);
  const io = setupSocketIO(server);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const sockets: Socket[] = [];

  after(async () => {
    for (const socket of sockets) socket.disconnect();
    // Disconnecting saves lastActiveAt; let that finish before the pool closes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    server.closeAllConnections();
    await io.close();
    await redis.close();
    await db.$client.end();
    await database.drop();
  });

  let userCount = 0;

  const createUser = async (): Promise<number> => {
    const { rows } = await database.client.query(
      "INSERT INTO users (email) VALUES ($1) RETURNING id",
      [`user${++userCount}@example.com`],
    );
    return rows[0].id;
  };

  const createUserWithProfile = async (
    overrides: { birthday?: string | null; isPublic?: boolean } = {},
  ): Promise<number> => {
    const id = await createUser();
    await database.client.query(
      `INSERT INTO profiles
         (user_id, display_name, gender, birthday, year, major, is_public, goals, vibes, interests)
       VALUES ($1, $2, 'other', $3, 'year-1', 'japanese', $4, '{study-buddy}', '{Chill}', '{Thesis}')`,
      [id, `User ${id}`, overrides.birthday ?? null, overrides.isPublic ?? true],
    );
    return id;
  };

  const request = async (
    userId: number,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: `token=${signToken(userId)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  };

  const connect = async (userId: number): Promise<Socket> => {
    const socket = connectSocket(base, {
      transports: ["websocket"],
      extraHeaders: { cookie: `token=${signToken(userId)}` },
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    // The server looks up class rooms after connecting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return socket;
  };

  return {
    base,
    sql: database.client,
    createUser,
    createUserWithProfile,
    request,
    connect,
  };
};
