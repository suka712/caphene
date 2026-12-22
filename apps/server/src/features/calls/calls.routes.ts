import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { SocketEvents } from "@caphne/shared/socket-events";
import { env } from "../../config/env.js";
import { db } from "../../db/db.js";
import { classes, profiles } from "../../db/schema.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { verifyMatchParticipant } from "../chat/chat.services.js";
import { getIO } from "../chat/socket.js";
import { getMembership } from "../classes/classes.services.js";
import { classRoom } from "../classes/classes.socket.js";
import {
  callsEnabled,
  createCallToken,
  getPeopleInCall,
  MAX_IN_CALL,
} from "./calls.services.js";

export const callsRouter = Router();
callsRouter.use(requireAuth);

callsRouter.get("/", (_req, res) => {
  res.json({ enabled: callsEnabled });
});

// Finds the call at /calls/class/:id or /calls/match/:id for someone in it.
// Sets who to tell when it starts, and what to call it for them.
const requireAccess = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const notFound = () => res.status(404).json({ message: "Call not found" });
  const { kind } = req.params;
  const id = Number(req.params.id);
  const userId = req.user!.id;
  if (!callsEnabled || !Number.isInteger(id) || id < 1 || id > 2_147_483_647) {
    return notFound();
  }

  const [me] = await db
    .select({ name: profiles.displayName, photoUrl: profiles.photoUrl })
    .from(profiles)
    .where(eq(profiles.userId, userId));
  if (!me) return notFound();

  if (kind === "class") {
    if (!(await getMembership(id, userId))) return notFound();
    const [found] = await db
      .select({ name: classes.name })
      .from(classes)
      .where(eq(classes.id, id));
    if (!found) return notFound();
    res.locals.audience = classRoom(id);
    res.locals.title = found.name;
  } else if (kind === "match") {
    const match = await verifyMatchParticipant(id, userId);
    if (!match) return notFound();
    const other = match.userId === userId ? match.matchedUserId : match.userId;
    res.locals.audience = `user:${other}`;
    res.locals.title = null;
  } else {
    return notFound();
  }

  res.locals.me = me;
  res.locals.room = `${kind}-${id}`;
  next();
};

const people = async (req: Request, res: Response) => {
  try {
    return await getPeopleInCall(res.locals.room);
  } catch (e) {
    console.error(`Error reaching LiveKit for ${res.locals.room}:`, e);
    res
      .status(502)
      .json({ message: "Calls aren't working right now. Try again soon." });
    return null;
  }
};

callsRouter.get("/:kind/:id", requireAccess, async (req, res) => {
  const inCall = await people(req, res);
  if (inCall) res.json({ people: inCall });
});

// When each room was last announced, so that rejoining doesn't ring again.
const announcedAt = new Map<string, number>();
const RING_AGAIN_MS = 60_000;

callsRouter.post("/:kind/:id", requireAccess, async (req, res) => {
  const { room, me, title, audience } = res.locals;
  const userId = req.user!.id;

  const inCall = await people(req, res);
  if (!inCall) return;

  const others = inCall.filter((p) => p.userId !== userId);
  if (others.length >= MAX_IN_CALL) {
    return res
      .status(409)
      .json({ message: `This call is full (${MAX_IN_CALL} people)` });
  }

  const now = Date.now();
  if (
    others.length === 0 &&
    now - (announcedAt.get(room) ?? 0) > RING_AGAIN_MS
  ) {
    for (const [key, at] of announcedAt) {
      if (now - at > RING_AGAIN_MS) announcedAt.delete(key);
    }
    announcedAt.set(room, now);
    getIO()
      .to(audience)
      .except(`user:${userId}`)
      .emit(SocketEvents.CALL_STARTED, {
        kind: req.params.kind,
        id: Number(req.params.id),
        caller: me.name,
        className: title,
      });
  }

  res.json({
    url: env.livekitUrl,
    token: createCallToken(room, { userId, ...me }),
  });
});
