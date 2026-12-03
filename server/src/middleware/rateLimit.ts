import type { RequestHandler } from "express";

export function createRateLimit(max: number, windowMs: number, now = Date.now): RequestHandler {
  let resetAt = 0;
  const counts = new Map<string, number>();
  return (req, res, next) => {
    const time = now();
    if (time >= resetAt) {
      counts.clear();
      resetAt = time + windowMs;
    }
    const key = req.ip ?? "unknown";
    const count = counts.get(key) ?? 0;
    if (count >= max || (!count && counts.size >= 10_000)) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((resetAt - time) / 1000))))
        .status(429).json({ message: "Too many requests. Try again shortly." });
      return;
    }
    counts.set(key, count + 1);
    next();
  };
}
