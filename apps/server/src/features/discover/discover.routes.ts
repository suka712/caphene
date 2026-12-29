import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import {
  type DiscoverCursor,
  getPublicProfiles,
  countPublicProfiles,
} from "./discover.services.js";
import { toPublicProfile } from "../profile/publicProfile.js";
import { parseId } from "../../utils/parseId.js";

export const discoverRouter = Router();

const LIMIT = 10;

const parseCursor = (updatedAt: unknown, id: unknown): DiscoverCursor | null => {
  const lastId = parseId(id);
  const isTime =
    typeof updatedAt === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(updatedAt) &&
    !Number.isNaN(Date.parse(updatedAt));
  return isTime && lastId ? { updatedAt, id: lastId } : null;
};

// Internal for profile display
discoverRouter.get("/count", requireAuth, async (req, res) => {
  const user = req.user!;

  try {
    const publicProfiles = await countPublicProfiles(user.id);
    res.json({ publicProfiles });
  } catch (e) {
    console.log(`Error getting public profile count: ${e}`);
    res.status(500).json({ error: "Something went wrong" });
  }
});

discoverRouter.get("/", requireAuth, async (req, res) => {
  const { updatedAt, id, major, year, interests } = req.query;
  const cursor = updatedAt || id ? parseCursor(updatedAt, id) : undefined;
  if (cursor === null) return res.status(400).json({ error: "Invalid cursor" });
  const user = req.user!;

  const filters = {
    major: typeof major === "string" ? major : undefined,
    year: typeof year === "string" ? year : undefined,
    interests: Array.isArray(interests)
      ? (interests as string[])
      : typeof interests === "string"
        ? [interests]
        : undefined,
  };

  const rows = await getPublicProfiles(user.id, cursor, LIMIT + 1, filters);
  const hasMore = rows.length > LIMIT;
  const profiles = hasMore ? rows.slice(0, LIMIT) : rows;
  const nextCursor = hasMore
    ? {
        updatedAt: profiles[profiles.length - 1].exactUpdatedAt,
        id: profiles[profiles.length - 1].id,
      }
    : null;

  res
    .status(200)
    .json({ profiles: profiles.map(toPublicProfile), nextCursor });
});
