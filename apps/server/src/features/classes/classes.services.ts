import { randomBytes } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { classConfig } from "../../config/classConfig.js";
import { db } from "../../db/db.js";
import {
  classes,
  classMembers,
  classMessages,
  profiles,
  studySessions,
  users,
} from "../../db/schema.js";
import { personName } from "../profile/person.js";

// Written with explicit names: drizzle drops the table prefix from columns in
// single-table selects, which would break these correlated subqueries.
const memberCount = sql<number>`(
  SELECT count(*)::int FROM class_members cm
  WHERE cm.class_id = "classes"."id" AND cm.removed_at IS NULL
)`.as("member_count");

const sessionIsUpcoming = sql`${studySessions.startsAt} + ${studySessions.durationMinutes} * interval '1 minute' > now()`;

const publicFields = {
  id: classes.id,
  name: classes.name,
  subject: classes.subject,
  description: classes.description,
  isPublic: classes.isPublic,
  memberCount,
};

export const getMembership = async (classId: number, userId: number) => {
  const [membership] = await db
    .select()
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, classId),
        eq(classMembers.userId, userId),
        isNull(classMembers.removedAt),
      ),
    );

  return membership ?? null;
};

export const getMyClassIds = async (userId: number) => {
  const rows = await db
    .select({ classId: classMembers.classId })
    .from(classMembers)
    .where(and(eq(classMembers.userId, userId), isNull(classMembers.removedAt)));

  return rows.map((r) => r.classId);
};

export const getMyClasses = async (userId: number) =>
  db
    .select({
      ...publicFields,
      role: classMembers.role,
      lastMessageAt: classes.lastMessageAt,
      unreadCount: sql<number>`(
        SELECT count(*)::int FROM class_messages m
        WHERE m.class_id = "classes"."id"
          AND m.id > "class_members"."last_read_message_id"
          AND m.sender_id <> "class_members"."user_id"
      )`.as("unread_count"),
      nextSessionAt: sql<Date | null>`(
        SELECT min(s.starts_at) FROM study_sessions s
        WHERE s.class_id = "classes"."id"
          AND s.starts_at + s.duration_minutes * interval '1 minute' > now()
      )`
        .mapWith(studySessions.startsAt)
        .as("next_session_at"),
    })
    .from(classMembers)
    .innerJoin(classes, eq(classes.id, classMembers.classId))
    .where(and(eq(classMembers.userId, userId), isNull(classMembers.removedAt)))
    .orderBy(
      desc(sql`coalesce(${classes.lastMessageAt}, ${classes.createdAt})`),
      desc(classes.id),
    );

// Public classes this user has never been in, newest first.
export const browseClasses = async (
  userId: number,
  search?: string,
  beforeId?: number,
) => {
  const pattern = search && `%${search.replace(/[\\%_]/g, "\\$&")}%`;

  const rows = await db
    .select(publicFields)
    .from(classes)
    .where(
      and(
        eq(classes.isPublic, true),
        sql`NOT EXISTS (
          SELECT 1 FROM class_members cm
          WHERE cm.class_id = "classes"."id" AND cm.user_id = ${userId}
        )`,
        pattern
          ? or(ilike(classes.name, pattern), ilike(classes.subject, pattern))
          : undefined,
        beforeId ? lt(classes.id, beforeId) : undefined,
      ),
    )
    .orderBy(desc(classes.id))
    .limit(classConfig.browsePageSize + 1);

  const hasMore = rows.length > classConfig.browsePageSize;
  return { classes: rows.slice(0, classConfig.browsePageSize), hasMore };
};

// Returns null when the user already owns as many classes as allowed.
export const createClass = async (
  userId: number,
  fields: {
    name: string;
    subject: string;
    description?: string;
    isPublic: boolean;
  },
) =>
  db.transaction(async (tx) => {
    // Locks the user so that requests sent together are counted one by one.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("no key update");

    const [owned] = await tx
      .select({ count: count() })
      .from(classMembers)
      .where(
        and(eq(classMembers.userId, userId), eq(classMembers.role, "owner")),
      );

    if (owned!.count >= classConfig.maxOwnedClasses) return null;

    const [created] = await tx
      .insert(classes)
      .values({
        name: fields.name.trim(),
        subject: fields.subject.trim(),
        description: fields.description?.trim() ?? "",
        isPublic: fields.isPublic,
        inviteCode: randomBytes(9).toString("base64url"),
      })
      .returning();

    await tx
      .insert(classMembers)
      .values({ classId: created!.id, userId, role: "owner" });

    return created!;
  });

export const updateClass = async (
  classId: number,
  fields: {
    name: string;
    subject: string;
    description?: string;
    isPublic: boolean;
  },
) => {
  await db
    .update(classes)
    .set({
      name: fields.name.trim(),
      subject: fields.subject.trim(),
      description: fields.description?.trim() ?? "",
      isPublic: fields.isPublic,
    })
    .where(eq(classes.id, classId));
};

export const getClassByInvite = async (code: string, userId: number) => {
  const [found] = await db
    .select(publicFields)
    .from(classes)
    .where(eq(classes.inviteCode, code));

  if (!found) return null;
  return { ...found, isMember: !!(await getMembership(found.id, userId)) };
};

type JoinResult = "joined" | "not-found" | "full" | "removed";

// `by` decides what lets the user in: a public class, or knowing its code.
export const joinClass = async (
  userId: number,
  by: { publicId: number } | { code: string },
): Promise<{ result: JoinResult; classId?: number }> =>
  db.transaction(async (tx) => {
    // Locks the class so that two people can't take the last place.
    const [found] = await tx
      .select({ id: classes.id })
      .from(classes)
      .where(
        "code" in by
          ? eq(classes.inviteCode, by.code)
          : and(eq(classes.id, by.publicId), eq(classes.isPublic, true)),
      )
      .for("update");

    if (!found) return { result: "not-found" };
    const classId = found.id;

    const members = await tx
      .select({ userId: classMembers.userId, removedAt: classMembers.removedAt })
      .from(classMembers)
      .where(eq(classMembers.classId, classId));

    const me = members.find((m) => m.userId === userId);
    if (me?.removedAt) return { result: "removed" };
    if (me) return { result: "joined", classId };

    if (members.filter((m) => !m.removedAt).length >= classConfig.maxMembers) {
      return { result: "full" };
    }

    // Messages from before they joined don't count as unread.
    const [last] = await tx
      .select({ id: sql<number>`coalesce(max(${classMessages.id}), 0)::int` })
      .from(classMessages)
      .where(eq(classMessages.classId, classId));

    await tx
      .insert(classMembers)
      .values({ classId, userId, lastReadMessageId: last!.id });

    return { result: "joined", classId };
  });

// When the owner leaves, the longest-standing member takes over. When the last
// member leaves, the class is deleted.
export const leaveClass = async (classId: number, userId: number) =>
  db.transaction(async (tx) => {
    await tx
      .select({ id: classes.id })
      .from(classes)
      .where(eq(classes.id, classId))
      .for("update");

    const [left] = await tx
      .delete(classMembers)
      .where(
        and(
          eq(classMembers.classId, classId),
          eq(classMembers.userId, userId),
          isNull(classMembers.removedAt),
        ),
      )
      .returning();

    if (left?.role !== "owner") return;

    const [next] = await tx
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(
        and(eq(classMembers.classId, classId), isNull(classMembers.removedAt)),
      )
      .orderBy(asc(classMembers.joinedAt), asc(classMembers.userId))
      .limit(1);

    if (!next) {
      await tx.delete(classes).where(eq(classes.id, classId));
      return;
    }

    await tx
      .update(classMembers)
      .set({ role: "owner" })
      .where(
        and(
          eq(classMembers.classId, classId),
          eq(classMembers.userId, next.userId),
        ),
      );
  });

export const removeMember = async (classId: number, userId: number) => {
  const removed = await db
    .update(classMembers)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(classMembers.classId, classId),
        eq(classMembers.userId, userId),
        eq(classMembers.role, "member"),
        isNull(classMembers.removedAt),
      ),
    )
    .returning({ userId: classMembers.userId });

  return removed.length > 0;
};

export const getClassDetail = async (classId: number) => {
  const [[found], members, sessions] = await Promise.all([
    db
      .select({ ...publicFields, inviteCode: classes.inviteCode })
      .from(classes)
      .where(eq(classes.id, classId)),
    db
      .select({
        userId: classMembers.userId,
        role: classMembers.role,
        displayName: personName,
        photoUrl: profiles.photoUrl,
        major: profiles.major,
        year: profiles.year,
      })
      .from(classMembers)
      .innerJoin(users, eq(users.id, classMembers.userId))
      .leftJoin(profiles, eq(profiles.userId, classMembers.userId))
      .where(
        and(eq(classMembers.classId, classId), isNull(classMembers.removedAt)),
      )
      .orderBy(asc(classMembers.joinedAt), asc(classMembers.userId)),
    db
      .select({
        id: studySessions.id,
        title: studySessions.title,
        startsAt: studySessions.startsAt,
        durationMinutes: studySessions.durationMinutes,
        createdBy: studySessions.createdBy,
      })
      .from(studySessions)
      .where(and(eq(studySessions.classId, classId), sessionIsUpcoming))
      .orderBy(asc(studySessions.startsAt), asc(studySessions.id)),
  ]);

  return found ? { ...found, members, sessions } : null;
};

const messageFields = {
  id: classMessages.id,
  classId: classMessages.classId,
  senderId: classMessages.senderId,
  senderName: personName,
  senderPhotoUrl: profiles.photoUrl,
  content: classMessages.content,
  createdAt: classMessages.createdAt,
};

export const getClassMessages = async (
  classId: number,
  limit: number,
  beforeId?: number,
) => {
  const rows = await db
    .select(messageFields)
    .from(classMessages)
    .innerJoin(users, eq(users.id, classMessages.senderId))
    .leftJoin(profiles, eq(profiles.userId, classMessages.senderId))
    .where(
      and(
        eq(classMessages.classId, classId),
        beforeId ? lt(classMessages.id, beforeId) : undefined,
      ),
    )
    .orderBy(desc(classMessages.id))
    .limit(limit);

  return rows.reverse();
};

export const createClassMessage = async (
  classId: number,
  senderId: number,
  content: string,
) => {
  const [created] = await db
    .insert(classMessages)
    .values({ classId, senderId, content })
    .returning({ id: classMessages.id });

  const [updated] = await db
    .update(classes)
    .set({ lastMessageAt: new Date() })
    .where(eq(classes.id, classId))
    .returning({ className: classes.name });

  const [message] = await db
    .select(messageFields)
    .from(classMessages)
    .innerJoin(users, eq(users.id, classMessages.senderId))
    .leftJoin(profiles, eq(profiles.userId, classMessages.senderId))
    .where(eq(classMessages.id, created!.id));

  return { ...message!, ...updated! };
};

export const markClassRead = async (classId: number, userId: number) => {
  await db
    .update(classMembers)
    .set({
      lastReadMessageId: sql`coalesce((
        SELECT max(m.id) FROM class_messages m WHERE m.class_id = ${classId}
      ), 0)`,
    })
    .where(
      and(eq(classMembers.classId, classId), eq(classMembers.userId, userId)),
    );
};

// Returns null when the class already has as many upcoming sessions as allowed.
export const createSession = async (
  classId: number,
  userId: number,
  fields: { title: string; startsAt: Date; durationMinutes: number },
) =>
  db.transaction(async (tx) => {
    // Locks the class so that requests sent together are counted one by one.
    const [found] = await tx
      .select({ className: classes.name })
      .from(classes)
      .where(eq(classes.id, classId))
      .for("no key update");

    const [upcoming] = await tx
      .select({ count: count() })
      .from(studySessions)
      .where(and(eq(studySessions.classId, classId), sessionIsUpcoming));

    if (upcoming!.count >= classConfig.maxUpcomingSessions) return null;

    const [created] = await tx
      .insert(studySessions)
      .values({
        classId,
        createdBy: userId,
        title: fields.title.trim(),
        startsAt: fields.startsAt,
        durationMinutes: fields.durationMinutes,
      })
      .returning();

    return { ...created!, ...found! };
  });

// The person who planned a session, or the class owner, can cancel it.
export const deleteSession = async (
  classId: number,
  sessionId: number,
  userId: number,
  isOwner: boolean,
) => {
  const deleted = await db
    .delete(studySessions)
    .where(
      and(
        eq(studySessions.id, sessionId),
        eq(studySessions.classId, classId),
        isOwner ? undefined : eq(studySessions.createdBy, userId),
      ),
    )
    .returning({ id: studySessions.id });

  return deleted.length > 0;
};
