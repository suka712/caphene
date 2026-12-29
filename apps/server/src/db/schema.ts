import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  date,
  uuid,
  pgEnum,
  unique,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  googleId: text("google_id").unique(),
  githubId: text("github_id").unique(),
  oauthPhotoUrl: text("oauth_user_photo"),
  lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
  // For people who joined a class with just a name. Once they have a profile,
  // its name is the one that counts.
  displayName: text("display_name"),
});

export type User = typeof users.$inferSelect;

export const profiles = pgTable("profiles", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  gender: text("gender").notNull(), // 'male' | 'female' | 'other'
  birthday: date("birthday"),
  year: text("year").notNull(), // 'year-1' | 'year-2' | ... | 'alumni' | 'other'
  major: text("major").notNull(),
  bio: text("bio").notNull().default(""),
  photoUrl: text("photo_url"),
  isPublic: boolean("is_public").notNull().default(false),
  notificationsEnabled: boolean("notifications_enabled").notNull().default(true),
  goals: text("goals").array().notNull(), // ['study-buddy', 'project-teammate', ...]
  vibes: text("vibes").array().notNull(), // ['introvert', 'night-owl', ...]
  interests: text("interests").array().notNull(), // ['Programming', 'Web Dev', ...]
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (t) => [
  // Discover's order, read backwards for the newest first.
  index("profiles_discover_idx").on(t.updatedAt, t.id).where(sql`${t.isPublic}`),
]);

export const emailCollection = pgTable("email_collection", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  collectedAt: timestamp("collected_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const swipeDecision = pgEnum("swipe_decision", ["like", "pass"]);
export type SwipeDecision = typeof swipeDecision.enumValues[number];

export const swipes = pgTable(
  "swipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetUserId: integer("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decision: swipeDecision("decision").notNull(),
  },
  (t) => [unique("swipes_unique").on(t.userId, t.targetUserId)],
);

export const dailyBatches = pgTable(
  "daily_batches",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    batchDate: date("batch_date").notNull(),
    candidateUserIds: integer("candidate_user_ids").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique("daily_batches_user_date_unique").on(t.userId, t.batchDate)],
);

export const matches = pgTable(
  "matches",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    matchedUserId: integer("matched_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  },
  // One match per pair of people, whichever of them started it.
  (t) => [
    uniqueIndex("matches_pair_unique").on(
      sql`LEAST(${t.userId}, ${t.matchedUserId})`,
      sql`GREATEST(${t.userId}, ${t.matchedUserId})`,
    ),
    index("matches_user_idx").on(t.userId),
    index("matches_matched_user_idx").on(t.matchedUserId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    senderId: integer("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    index("messages_match_idx").on(t.matchId, t.id),
    // Most messages have been read, so this one stays small.
    index("messages_unread_idx").on(t.matchId).where(sql`${t.readAt} IS NULL`),
  ],
);

export const classes = pgTable("classes", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  subject: text("subject").notNull(), // free text, e.g. "PRF192" or "JLPT N3"
  description: text("description").notNull().default(""),
  // Public classes can be found and joined by anyone; the rest need the code.
  isPublic: boolean("is_public").notNull().default(true),
  inviteCode: text("invite_code").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
});

export const classRole = pgEnum("class_role", ["owner", "member"]);
export type ClassRole = (typeof classRole.enumValues)[number];

export const classMembers = pgTable(
  "class_members",
  {
    classId: integer("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: classRole("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastReadMessageId: integer("last_read_message_id").notNull().default(0),
    // Set when the owner removes someone. The row stays so they can't rejoin.
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.classId, t.userId] }),
    index("class_members_user_idx").on(t.userId),
    uniqueIndex("class_members_one_owner")
      .on(t.classId)
      .where(sql`${t.role} = 'owner'`),
  ],
);

export const classMessages = pgTable(
  "class_messages",
  {
    id: serial("id").primaryKey(),
    classId: integer("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    senderId: integer("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("class_messages_class_idx").on(t.classId, t.id)],
);

export const studySessions = pgTable(
  "study_sessions",
  {
    id: serial("id").primaryKey(),
    classId: integer("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    createdBy: integer("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("study_sessions_class_idx").on(t.classId, t.startsAt)],
);
