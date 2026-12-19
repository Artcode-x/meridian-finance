'use strict';
/**
 * Простой in-memory rate limiter (фиксированное окно).
 * TODO(scale): при запуске нескольких инстансов вынести счётчики в Redis.
 */
const { HttpError } = require('./http');

function createRateLimiter({ windowMs, max, keyFn, name = 'rate' }) {
  const hits = new Map(); // key -> { count, resetAt }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, Math.min(windowMs, 60000));
  if (timer.unref) timer.unref();

  const middleware = (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return next(new HttpError(429, 'rate_limited', 'Слишком много запросов, попробуйте позже', { retryAfter, limiter: name }));
    }
    return next();
  };
  middleware._hits = hits; // для тестов
  return middleware;
}

const byIp = (req) => req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
const byUser = (req) => (req.user && req.user.id) || byIp(req);

module.exports = { createRateLimiter, byIp, byUser };
