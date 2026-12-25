import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import type { Static } from "typebox";
import { eq } from "drizzle-orm";
import { SocketEvents } from "@caphne/shared/socket-events";
import { db } from "../../db/db.js";
import { profiles } from "../../db/schema.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { validateBody } from "../../middleware/validateBody.js";
import { parseId } from "../../utils/parseId.js";
import { getIO } from "../chat/socket.js";
import { dropFromCall } from "../calls/calls.services.js";
import { classRoom } from "./classes.socket.js";
import {
  browseClasses,
  createClass,
  createSession,
  deleteSession,
  getClassByInvite,
  getClassDetail,
  getClassMessages,
  getMembership,
  getMyClasses,
  joinClass,
  leaveClass,
  removeMember,
  updateClass,
} from "./classes.services.js";
import {
  classMessages,
  classSchema,
  sessionMessages,
  sessionSchema,
} from "./classes.validation.js";

export const classesRouter = Router();
classesRouter.use(requireAuth);

const NOT_FOUND = { message: "Class not found" };

// Non-members get the same answer whether or not the class exists.
const requireMember = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const classId = parseId(req.params.classId);
  const membership = classId && (await getMembership(classId, req.user!.id));
  if (!membership) return res.status(404).json(NOT_FOUND);

  res.locals.classId = classId;
  res.locals.isOwner = membership.role === "owner";
  next();
};

const requireOwner = (_req: Request, res: Response, next: NextFunction) => {
  if (!res.locals.isOwner) {
    return res.status(403).json({ message: "Only the class owner can do that" });
  }
  next();
};

// Classes show members by their profile, so there has to be one.
const requireProfile = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const [profile] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.userId, req.user!.id));
  if (!profile) {
    return res.status(403).json({ message: "Finish your profile first" });
  }
  next();
};

const announceChange = (classId: number) =>
  getIO().to(classRoom(classId)).emit(SocketEvents.CLASS_CHANGED, { classId });

const enterRoom = (classId: number, userId: number) =>
  getIO().in(`user:${userId}`).socketsJoin(classRoom(classId));

const exitRoom = (classId: number, userId: number) =>
  getIO().in(`user:${userId}`).socketsLeave(classRoom(classId));

classesRouter.get("/", async (req, res) => {
  res.json({ classes: await getMyClasses(req.user!.id) });
});

classesRouter.post(
  "/",
  requireProfile,
  validateBody(classSchema, classMessages),
  async (req, res) => {
    const userId = req.user!.id;
    const created = await createClass(
      userId,
      req.body as Static<typeof classSchema>,
    );
    if (!created) {
      return res
        .status(409)
        .json({ message: "You already own the maximum number of classes" });
    }
    enterRoom(created.id, userId);
    res.status(201).json({ id: created.id });
  },
);

classesRouter.get("/browse", async (req, res) => {
  const { q, before } = req.query;
  const search = typeof q === "string" ? q.trim().slice(0, 60) : undefined;
  res.json(
    await browseClasses(req.user!.id, search, parseId(before) ?? undefined),
  );
});

classesRouter.get("/invite/:code", async (req, res) => {
  const found = await getClassByInvite(req.params.code, req.user!.id);
  if (!found) {
    return res.status(404).json({ message: "This invite link doesn't work" });
  }
  res.json(found);
});

const join = async (
  req: Request,
  res: Response,
  by: { publicId: number } | { code: string },
) => {
  const userId = req.user!.id;
  const { result, classId } = await joinClass(userId, by);

  if (result === "not-found") return res.status(404).json(NOT_FOUND);
  if (result === "full") {
    return res.status(409).json({ message: "This class is full" });
  }
  if (result === "removed") {
    return res
      .status(403)
      .json({ message: "The owner removed you from this class" });
  }

  enterRoom(classId!, userId);
  announceChange(classId!);
  res.json({ id: classId });
};

classesRouter.post("/invite/:code", requireProfile, (req, res) =>
  join(req, res, { code: String(req.params.code) }),
);

classesRouter.post("/:classId/join", requireProfile, (req, res) =>
  join(req, res, { publicId: parseId(req.params.classId) ?? 0 }),
);

classesRouter.get("/:classId", requireMember, async (_req, res) => {
  const detail = await getClassDetail(res.locals.classId);
  if (!detail) return res.status(404).json(NOT_FOUND);
  res.json(detail);
});

classesRouter.put(
  "/:classId",
  requireMember,
  requireOwner,
  validateBody(classSchema, classMessages),
  async (req, res) => {
    const { classId } = res.locals;
    await updateClass(classId, req.body as Static<typeof classSchema>);
    announceChange(classId);
    res.json({ id: classId });
  },
);

classesRouter.post("/:classId/leave", requireMember, async (req, res) => {
  const { classId } = res.locals;
  const userId = req.user!.id;
  await leaveClass(classId, userId);
  exitRoom(classId, userId);
  dropFromCall(`class-${classId}`, userId);
  announceChange(classId);
  res.json({ id: classId });
});

classesRouter.delete(
  "/:classId/members/:userId",
  requireMember,
  requireOwner,
  async (req, res) => {
    const { classId } = res.locals;
    const userId = parseId(req.params.userId);
    if (!userId || !(await removeMember(classId, userId))) {
      return res.status(404).json({ message: "Member not found" });
    }
    // Before they leave the room, so their open page finds out too.
    announceChange(classId);
    exitRoom(classId, userId);
    dropFromCall(`class-${classId}`, userId);
    res.json({ id: classId });
  },
);

classesRouter.get("/:classId/messages", requireMember, async (req, res) => {
  const limit = Math.min(parseId(req.query.limit) ?? 50, 100);
  const beforeId = parseId(req.query.before) ?? undefined;
  res.json({
    messages: await getClassMessages(res.locals.classId, limit, beforeId),
  });
});

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

classesRouter.post(
  "/:classId/sessions",
  requireMember,
  validateBody(sessionSchema, sessionMessages),
  async (req, res) => {
    const { classId } = res.locals;
    const { title, startsAt, durationMinutes } = req.body as Static<
      typeof sessionSchema
    >;

    // A session can start right now, so allow for a slow form or clock.
    const start = new Date(startsAt);
    const wait = start.getTime() - Date.now();
    if (!(wait > -5 * 60 * 1000 && wait < YEAR_MS)) {
      const message = "Pick a time from now up to a year ahead";
      return res
        .status(400)
        .json({ message, fieldErrors: { startsAt: message } });
    }

    const created = await createSession(classId, req.user!.id, {
      title,
      startsAt: start,
      durationMinutes,
    });
    if (!created) {
      return res
        .status(409)
        .json({ message: "This class has too many upcoming sessions" });
    }
    announceChange(classId);
    getIO()
      .to(classRoom(classId))
      .except(`user:${req.user!.id}`)
      .emit(SocketEvents.CLASS_SESSION_PLANNED, {
        classId,
        className: created.className,
        title: created.title,
        startsAt: created.startsAt,
      });
    res.status(201).json({ id: created.id });
  },
);

classesRouter.delete(
  "/:classId/sessions/:sessionId",
  requireMember,
  async (req, res) => {
    const { classId, isOwner } = res.locals;
    const sessionId = parseId(req.params.sessionId);
    if (
      !sessionId ||
      !(await deleteSession(classId, sessionId, req.user!.id, isOwner))
    ) {
      return res.status(404).json({ message: "Session not found" });
    }
    announceChange(classId);
    res.json({ id: sessionId });
  },
);
