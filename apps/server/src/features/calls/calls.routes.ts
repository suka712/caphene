import express, { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { SocketEvents } from "@caphne/shared/socket-events";
import { env } from "../../config/env.js";
import { db } from "../../db/db.js";
import { classes } from "../../db/schema.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { parseId } from "../../utils/parseId.js";
import { verifyMatchParticipant } from "../chat/chat.services.js";
import { getIO } from "../chat/socket.js";
import { getMembership } from "../classes/classes.services.js";
import { classRoom } from "../classes/classes.socket.js";
import { getPerson } from "../profile/person.js";
import {
  type CallEvent,
  callsEnabled,
  createCallToken,
  getPeopleInCall,
  MAX_IN_CALL,
  readCallEvent,
  recordCallEvent,
} from "./calls.services.js";

export const callsRouter = Router();
callsRouter.use(requireAuth);

callsRouter.get("/", (_req, res) => {
  res.json({ enabled: callsEnabled });
});

// Finds the call of a class or a match for someone in it: who to tell when it
// starts, and what to call it for them.
const findCall = async (kind: unknown, id: number, userId: number) => {
  if (kind === "class") {
    if (!(await getMembership(id, userId))) return null;
    const [found] = await db
      .select({ name: classes.name })
      .from(classes)
      .where(eq(classes.id, id));
    return found ? { audience: classRoom(id), title: found.name } : null;
  }
  if (kind === "match") {
    const match = await verifyMatchParticipant(id, userId);
    if (!match) return null;
    const other = match.userId === userId ? match.matchedUserId : match.userId;
    return { audience: `user:${other}`, title: null };
  }
  return null;
};

// For /calls/class/:id and /calls/match/:id.
const requireAccess = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const { kind } = req.params;
  const id = parseId(req.params.id);
  const userId = req.user!.id;
  const me = callsEnabled && id ? await getPerson(userId) : null;
  if (!me || !id || !(await findCall(kind, id, userId))) {
    return res.status(404).json({ message: "Call not found" });
  }

  res.locals.me = me;
  res.locals.room = `${kind}-${id}`;
  next();
};

callsRouter.get("/:kind/:id", requireAccess, async (_req, res) => {
  res.json({ people: await getPeopleInCall(res.locals.room) });
});

callsRouter.post("/:kind/:id", requireAccess, async (req, res) => {
  const { room, me } = res.locals;
  const userId = req.user!.id;

  const inCall = await getPeopleInCall(room);
  const others = inCall.filter((p) => p.userId !== userId);
  if (others.length >= MAX_IN_CALL) {
    return res
      .status(409)
      .json({ message: `This call is full (${MAX_IN_CALL} people)` });
  }

  res.json({
    url: env.livekitUrl,
    token: createCallToken(room, { userId, ...me }),
  });
});

// When each room was last announced, so that rejoining doesn't ring again.
const announcedAt = new Map<string, number>();
const RING_AGAIN_MS = 60_000;

// Rings the others when the first person is in, and not when they ask to join:
// LiveKit turns people away once the month's free minutes are used up.
const ringIfFirst = async ({ room, participant }: CallEvent) => {
  const [, kind, id] = room?.name.match(/^(class|match)-(\d+)$/) ?? [];
  if (!room || !participant || !kind) return;
  const userId = Number(participant.identity);

  const inCall = await getPeopleInCall(room.name);
  if (inCall.some((p) => p.userId !== userId)) return;

  const now = Date.now();
  if (now - (announcedAt.get(room.name) ?? 0) <= RING_AGAIN_MS) return;
  const call = await findCall(kind, Number(id), userId);
  if (!call) return;

  for (const [key, at] of announcedAt) {
    if (now - at > RING_AGAIN_MS) announcedAt.delete(key);
  }
  announcedAt.set(room.name, now);
  getIO()
    .to(call.audience)
    .except(`user:${userId}`)
    .emit(SocketEvents.CALL_STARTED, {
      kind,
      id: Number(id),
      caller: participant.name ?? "",
      className: call.title,
    });
};

// LiveKit reports here who joins and leaves. It has no account, so this stays
// outside callsRouter, and is checked by its signature instead.
export const callEventsRouter = Router();

callEventsRouter.post(
  "/",
  express.raw({ type: "application/webhook+json" }),
  async (req, res) => {
    const event = readCallEvent(req.body, req.get("authorization"));
    if (!event) return res.status(401).json({ message: "Invalid signature" });

    await recordCallEvent(event);
    if (event.event === "participant_joined") await ringIfFirst(event);
    res.json({ received: true });
  },
);
