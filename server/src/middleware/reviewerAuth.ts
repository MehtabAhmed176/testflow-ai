import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { json, Router } from "express";
import type { Request, RequestHandler } from "express";
import { createRateLimit } from "./rateLimit.js";

const cookieName = "reviewer_session";
const hash = (value: string) => createHash("sha256").update(value).digest();

export function createReviewerAuth({
  origin,
  now = Date.now,
  sessionMs = 8 * 60 * 60 * 1000,
  attempts = 10,
  attemptWindowMs = 60_000,
}: {
  origin: string;
  now?: () => number;
  sessionMs?: number;
  attempts?: number;
  attemptWindowMs?: number;
}) {
  const username = process.env.REVIEWER_USERNAME;
  const password = process.env.REVIEWER_PASSWORD;
  const sessions = new Map<string, number>();
  const router = Router();
  const limitLogin = createRateLimit(attempts, attemptWindowMs, now);
  const cookie = (req: Request) => ({
    httpOnly: true, sameSite: "lax" as const, secure: req.secure, path: "/api",
  });
  const sessionId = (req: Request) => req.headers.cookie?.split(";")
    .map((item) => item.trim()).find((item) => item.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  const sameOrigin: RequestHandler = (req, res, next) => {
    if (req.headers.origin && req.headers.origin !== origin) {
      res.status(403).json({ message: "Origin is not allowed" });
      return;
    }
    next();
  };
  const requireReviewer: RequestHandler = (req, res, next) => {
    const id = sessionId(req);
    if (!id || (sessions.get(id) ?? 0) <= now()) {
      if (id) sessions.delete(id);
      res.set("Cache-Control", "no-store").status(401).json({
        code: "REVIEWER_SESSION_REQUIRED",
        message: "Sign in to continue",
      });
      return;
    }
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) next();
    else sameOrigin(req, res, next);
  };

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.post("/login", sameOrigin, limitLogin, json({ limit: "4kb" }), (req, res) => {
    const input = req.body;
    if (!username || !password) {
      res.status(503).json({ message: "Reviewer sign-in is not configured on the server" });
      return;
    }
    if (typeof input?.username !== "string" ||
        typeof input?.password !== "string" ||
        !timingSafeEqual(hash(input.username), hash(username)) ||
        !timingSafeEqual(hash(input.password), hash(password))) {
      res.status(401).json({ message: "Invalid reviewer credentials" });
      return;
    }
    for (const [id, expires] of sessions) {
      if (expires <= now()) sessions.delete(id);
    }
    const previous = sessionId(req);
    if (previous) sessions.delete(previous);
    if (sessions.size >= 1000) {
      res.status(503).json({ message: "Reviewer session capacity reached" });
      return;
    }
    const id = randomBytes(32).toString("base64url");
    sessions.set(id, now() + sessionMs);
    res.cookie(cookieName, id, { ...cookie(req), maxAge: sessionMs }).json({ authenticated: true });
  });
  router.get("/session", requireReviewer, (_req, res) => res.json({ authenticated: true }));
  router.post("/logout", sameOrigin, (req, res) => {
    const id = sessionId(req);
    if (id) sessions.delete(id);
    res.clearCookie(cookieName, cookie(req)).sendStatus(204);
  });
  return { router, requireReviewer };
}
