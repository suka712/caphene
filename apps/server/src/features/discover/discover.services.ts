import { db } from "../../db/db.js";
import { profiles } from "../../db/schema.js";
import {
  and,
  arrayOverlaps,
  count,
  desc,
  eq,
  getTableColumns,
  ne,
  sql,
} from "drizzle-orm";

export type DiscoverFilters = {
  major?: string;
  year?: string;
  interests?: string[];
};

// The last profile someone has seen. Its time is text because a Date only has
// milliseconds and Postgres has microseconds, which would skip profiles.
export type DiscoverCursor = { updatedAt: string; id: number };

const exactUpdatedAt = sql<string>`to_char(${profiles.updatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const getPublicProfiles = async (
  userId: number,
  cursor?: DiscoverCursor,
  limit: number = 10,
  filters?: DiscoverFilters,
) => {
  const publicProfiles = await db
    .select({ ...getTableColumns(profiles), exactUpdatedAt })
    .from(profiles)
    .where(and(
      // Written like profiles_discover_idx, which only has public profiles.
      sql`${profiles.isPublic}`,
      ne(profiles.userId, userId),
      filters?.major ? eq(profiles.major, filters.major) : undefined,
      filters?.year ? eq(profiles.year, filters.year) : undefined,
      filters?.interests && filters.interests.length > 0
        ? arrayOverlaps(profiles.interests, filters.interests)
        : undefined,
      // Compared as a pair, so that later pages start in the index where the last
      // one ended.
      cursor
        ? sql`(${profiles.updatedAt}, ${profiles.id}) < (${cursor.updatedAt}::timestamptz, ${cursor.id}::int)`
        : undefined
    ))
    .orderBy(desc(profiles.updatedAt), desc(profiles.id))
    .limit(limit);

  return publicProfiles;
};

export const countPublicProfiles = async (userId: number) => {
  const [row] = await db
    .select({ count: count() })
    .from(profiles)
    .where(and(eq(profiles.isPublic, true), ne(profiles.userId, userId)));

  return row?.count ?? 0;
};
