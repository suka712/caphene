import { eq, sql } from "drizzle-orm";
import { db } from "../../db/db.js";
import { profiles, users } from "../../db/schema.js";

// The name other people see. The query needs users, and profiles left joined.
export const personName = sql<string>`coalesce(${profiles.displayName}, ${users.displayName})`;

// Returns null for someone who hasn't given a name yet.
export const getPerson = async (userId: number) => {
  const [person] = await db
    .select({ name: personName, photoUrl: profiles.photoUrl })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId));

  return person?.name ? person : null;
};
