import { Router } from "express";
import { db } from "../../db/db.js";
import { emailCollection } from "../../db/schema.js";

export const emailRouter = Router();

emailRouter.post("/", async (req, res) => {
  const email = req.body?.email;

  if (!email || typeof email !== "string") {
    return res.status(400).json({ error: "Email is required" });
  }

  try {
    const [saved] = await db
      .insert(emailCollection)
      .values({ email })
      .onConflictDoNothing()
      .returning({ id: emailCollection.id });
    if (!saved) {
      return res.status(409).json({ error: "Email already registered" });
    }
    res.status(201).json({ message: "Email collected" });
  } catch (e) {
    console.error("Error saving an email:", e);
    res.status(500).json({ error: "Failed to save email" });
  }
});
