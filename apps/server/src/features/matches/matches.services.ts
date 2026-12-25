import { db } from "../../db/db.js";
import { matches, users, profiles } from "../../db/schema.js";
import { and, count, desc, eq, notInArray, or, sql } from "drizzle-orm";
import { userIsOnline } from "../chat/socket.js";

// The only place matches are inserted. Two people share at most one match, no
// matter who started it; matches_pair_unique settles concurrent calls.
export const findOrCreateMatch = async (
  userId: number,
  targetUserId: number,
) => {
  const [created] = await db
    .insert(matches)
    .values({ userId, matchedUserId: targetUserId })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  const [existing] = await db
    .select()
    .from(matches)
    .where(
      or(
        and(eq(matches.userId, userId), eq(matches.matchedUserId, targetUserId)),
        and(eq(matches.userId, targetUserId), eq(matches.matchedUserId, userId)),
      ),
    )
    .limit(1);

  return existing!;
};

export const generateMatch = async (userId: number) => {
  const existingMatches = await db
    .select({ userId: matches.userId, matchedUserId: matches.matchedUserId })
    .from(matches)
    .where(or(eq(matches.userId, userId), eq(matches.matchedUserId, userId)));

  const excludeIds = [
    userId,
    ...existingMatches.map((m) =>
      m.userId === userId ? m.matchedUserId : m.userId,
    ),
  ];

  // Someone who never finished signing up has no profile to show.
  const [candidate] = await db
    .select({ id: profiles.userId })
    .from(profiles)
    .where(notInArray(profiles.userId, excludeIds))
    .orderBy(sql`RANDOM()`)
    .limit(1);

  if (!candidate) {
    return null;
  }

  return findOrCreateMatch(userId, candidate.id);
};

// Discover is a public directory (profiles opted in via isPublic), so
// starting a chat from there doesn't go through the swipe/like flow -
// it just finds or creates the match directly, same as a mutual like would.
export const findOrCreatePublicMatch = async (
  userId: number,
  targetUserId: number,
) => {
  const [targetProfile] = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(and(eq(profiles.userId, targetUserId), eq(profiles.isPublic, true)));

  if (!targetProfile) {
    return null;
  }

  return findOrCreateMatch(userId, targetUserId);
};

const isMine = (userId: number) =>
  or(eq(matches.userId, userId), eq(matches.matchedUserId, userId));

const theOtherOne = (userId: number) =>
  eq(
    users.id,
    sql`CASE WHEN ${matches.userId} = ${userId} THEN ${matches.matchedUserId} ELSE ${matches.userId} END`,
  );

// A user's matches, each seen from their side: who the other person is and how
// many of that person's messages are unread.
const selectMatches = (userId: number, matchId?: number) =>
  db
    .select({
      matchId: matches.id,
      matchedUserId: users.id,
      displayName: profiles.displayName,
      major: profiles.major,
      year: profiles.year,
      photoUrl: profiles.photoUrl,
      matchedAt: matches.createdAt,
      lastActiveAt: users.lastActiveAt,
      unreadCount: sql<number>`(
        SELECT count(*)::int FROM messages m
        WHERE m.match_id = "matches"."id"
          AND m.sender_id <> ${userId}
          AND m.read_at IS NULL
      )`.as("unread_count"),
      lastMessageAt: matches.lastMessageAt,
    })
    .from(matches)
    .innerJoin(users, theOtherOne(userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(
      and(
        isMine(userId),
        matchId === undefined ? undefined : eq(matches.id, matchId),
      ),
    )
    .orderBy(
      desc(sql`coalesce(${matches.lastMessageAt}, ${matches.createdAt})`),
      desc(matches.id),
    );

const withOnline = ({
  matchedUserId,
  ...match
}: Awaited<ReturnType<typeof selectMatches>>[number]) => ({
  ...match,
  isOnline: userIsOnline(matchedUserId),
});

export const getAllMatches = async (userId: number) =>
  (await selectMatches(userId)).map(withOnline);

export const getMatch = async (userId: number, matchId: number) => {
  const [match] = await selectMatches(userId, matchId);
  return match ? withOnline(match) : null;
};

// Counts what getAllMatches lists: people whose profile still exists.
export const countMatches = async (userId: number) => {
  const [row] = await db
    .select({ count: count() })
    .from(matches)
    .innerJoin(users, theOtherOne(userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(isMine(userId));

  return row!.count;
};
