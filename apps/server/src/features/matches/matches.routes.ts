import { Router } from "express";
import {
  countMatches,
  findOrCreatePublicMatch,
  getAllMatches,
  getMatch,
} from "./matches.services.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { User } from "../../db/schema.js";
import { parseId } from "../../utils/parseId.js";

export const matchesRouter = Router();

matchesRouter.get("/", requireAuth, async (req, res) => {
  const user = req.user as User;

  try {
    res.json({ matches: await getAllMatches(user.id) });
  } catch (e) {
    console.log(`Error getting all matches: ${e}`);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// Start a chat with a profile found through Discover.
matchesRouter.post("/:targetUserId", requireAuth, async (req, res) => {
  const user = req.user as User;
  const targetUserId = parseId(req.params.targetUserId);

  if (!targetUserId || targetUserId === user.id) {
    res.status(400).json({ error: "Invalid target user" });
    return;
  }

  try {
    const match = await findOrCreatePublicMatch(user.id, targetUserId);
    if (!match) {
      res.status(404).json({ error: "Profile not found" });
      return;
    }
    res.json({ match });
  } catch (e) {
    console.log(`Error starting chat: ${e}`);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// Internal for profile display
matchesRouter.get("/count", requireAuth, async (req, res) => {
  const user = req.user as User;

  try {
    res.json({ matchCount: await countMatches(user.id) });
  } catch (e) {
    console.log(`Error getting match count: ${e}`);
    res.status(500).json({ error: "Something went wrong" });
  }
});

matchesRouter.get("/:matchId", requireAuth, async (req, res) => {
  const user = req.user as User;
  const matchId = parseId(req.params.matchId);

  try {
    const match = matchId && (await getMatch(user.id, matchId));
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    res.json({ match });
  } catch (e) {
    console.log(`Error getting match: ${e}`);
    res.status(500).json({ error: "Something went wrong" });
  }
});
