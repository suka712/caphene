import { sql } from "drizzle-orm";
import { Router } from "express";
import { db } from "../../db/db.js";
import { globalLimiter } from "../../middleware/rateLimit.js";

export const healthRouter = Router();

// Says only that the process runs, so that a database problem doesn't look like
// a reason to restart it.
healthRouter.get("/", (req, res) => {
  const uptimeSeconds = process.uptime();
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);
  const seconds = Math.floor(uptimeSeconds % 60);

  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: `${hours}h ${minutes}m ${seconds}s`,
  });
});

// Says whether requests can be served. A deploy waits for this one.
healthRouter.get("/ready", globalLimiter, async (_req, res) => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("no answer in 3s")), 3000);
      }),
    ]);
    res.json({ status: "ready" });
  } catch (e) {
    console.error("Not ready, the database didn't answer:", e);
    res.status(503).json({ status: "not ready" });
  } finally {
    clearTimeout(timer);
  }
});
