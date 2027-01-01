'use strict';

/**
 * Small in-memory brute-force guard for login attempts.
 * Keyed by client IP only: rotating or nonexistent usernames must share the
 * same failure budget, otherwise they bypass the limiter entirely. Pruned
 * automatically.
 */
function createLoginRateLimiter({ maxAttempts = 8, windowMs = 15 * 60 * 1000, lockMs = 10 * 60 * 1000 } = {}) {
  const attempts = new Map();

  function prune(now) {
    for (const [key, entry] of attempts) {
      if (entry.resetAt <= now && entry.lockedUntil <= now) attempts.delete(key);
    }
    if (attempts.size > 2000) {
      const sorted = [...attempts.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
      for (let i = 0; i < sorted.length - 1000; i++) attempts.delete(sorted[i][0]);
    }
  }

  function check(key) {
    const now = Date.now();
    prune(now);
    const entry = attempts.get(key);
    if (!entry) return { allowed: true, retryAfterSeconds: 0 };
    if (entry.lockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
    }
    if (entry.resetAt <= now) {
      attempts.delete(key);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function fail(key) {
    const now = Date.now();
    let entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs, lockedUntil: 0 };
      attempts.set(key, entry);
    }
    entry.count += 1;
    if (entry.count >= maxAttempts) {
      entry.lockedUntil = now + lockMs;
      entry.count = 0;
      entry.resetAt = now + windowMs;
    }
  }

  function succeed(key) {
    attempts.delete(key);
  }

  return { check, fail, succeed };
}

module.exports = { createLoginRateLimiter };
