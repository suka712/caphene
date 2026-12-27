import { Router } from "express";
import { passport } from "./passport.js";
import { signToken, setAuthCookie, clearAuthCookie } from "./jwt.service.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { authLimiter } from "../../middleware/rateLimit.js";
import { env } from "../../config/env.js";
import type { User } from "../../db/schema.js";

export const authRouter = Router();

// People who came for a class may not have a profile, so they go to theirs.
const afterSignIn = (user: User) =>
  `${env.clientUrl}/${user.displayName ? "classes" : "profile"}`;

authRouter.get(
  "/google",
  authLimiter,
  passport.authenticate("google", {
    session: false,
    scope: ["profile", "email"],
  }),
);

authRouter.get(
  "/google/callback",
  authLimiter,
  passport.authenticate("google", {
    session: false,
    failureRedirect: env.clientUrl,
  }),
  (req, res) => {
    const user = req.user as User;
    const token = signToken(user.id);
    setAuthCookie(res, token);
    res.redirect(afterSignIn(user));
  },
);

authRouter.get(
  "/github",
  authLimiter,
  passport.authenticate("github", {
    session: false,
    scope: ["user:email"],
  }),
);

authRouter.get(
  "/github/callback",
  authLimiter,
  passport.authenticate("github", {
    session: false,
    failureRedirect: env.clientUrl,
  }),
  (req, res) => {
    const user = req.user as User;
    const token = signToken(user.id);
    setAuthCookie(res, token);
    res.redirect(afterSignIn(user));
  },
);

authRouter.get("/me", requireAuth, (req, res) => {
  const user = req.user as User;
  res.json({
    user: {
      id: user.id,
      email: user.email,
      oauthPhotoUrl: user.oauthPhotoUrl,
      displayName: user.displayName,
    },
  });
});

authRouter.post("/logout", (req, res) => {
  clearAuthCookie(res);
  res.json({ message: "Logged out successfully" });
});
