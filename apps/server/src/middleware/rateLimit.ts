import type { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { verifyToken } from "../features/auth/jwt.service.js";

// Everyone on a campus network can share one IP address, so signed-in people
// are counted one by one. The token is verified, so a made-up one gets nowhere.
const keyGenerator = (req: Request) => {
  const payload = req.cookies?.token && verifyToken(req.cookies.token);
  return payload ? `user:${payload.userId}` : ipKeyGenerator(req.ip ?? "");
};

const limiter = (windowMinutes: number, limit: number) =>
  rateLimit({
    keyGenerator,
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });

// Applied to every route, per person or IP (in-memory, single instance).
export const globalLimiter = limiter(1, 120);
// Only the sign-in routes. Signing in takes three requests, and a whole class
// can do it at once from one network.
export const authLimiter = limiter(15, 200);
// Unauthenticated / abusable endpoints.
export const emailCollectionLimiter = limiter(60, 10);
// Write endpoints.
export const swipeLimiter = limiter(1, 30);

// Per-socket sliding window for chat messages.
export const createSocketLimiter = (limit: number, windowMs: number) => {
  let hits: number[] = [];
  return () => {
    const now = Date.now();
    hits = hits.filter((t) => now - t < windowMs);
    if (hits.length >= limit) return false;
    hits.push(now);
    return true;
  };
};
