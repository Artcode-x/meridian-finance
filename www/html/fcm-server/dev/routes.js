'use strict';
const crypto = require('crypto');
const express = require('express');
const { HttpError, asyncHandler } = require('../shared/http');
const { createRateLimiter, byIp } = require('../shared/rateLimit');
const { isDevModeAllowed } = require('../auth/devGuard');

/**
 * Тестовый режим для Expo Go. Включает «всё сразу»: подписку (premium), AI-аналитику, все индикаторы.
 *
 *   GET  /api/dev/status                  -> { available, env }   (публичный, без секретов)
 *   POST /api/dev/enable-all-features     -> { ok, entitlements }
 *   POST /api/dev/disable-all-features    -> { ok, entitlements }
 *
 * Защита от включения в production (все слои независимы):
 *   1. loadConfig(): APP_ENV=production + DEV_MODE_ENABLED=true => процесс не стартует.
 *   2. Эти роуты на КАЖДЫЙ запрос проверяют isDevModeAllowed(config) и в production отвечают 403
 *      ещё до авторизации и до обращения к БД.
 *   3. entitlements.buildEntitlements() игнорирует dev-гранты в production
 *      (даже если запись попала в БД, например при копировании данных со staging).
 *   4. Токены привязаны к APP_ENV: токен staging не принимается production.
 *   5. Опционально DEV_ACCESS_KEY: заголовок x-dev-key (общий секрет тестировщиков).
 */
function createDevRouter({ config, requireAuth, store, entitlements, logger }) {
  const router = express.Router();
  const limiter = createRateLimiter({ windowMs: 3600 * 1000, max: 60, keyFn: byIp, name: 'dev' });

  const guard = (req, res, next) => {
    if (!isDevModeAllowed(config)) {
      return next(new HttpError(403, 'dev_mode_disabled', 'Тестовый режим недоступен в этом окружении'));
    }
    if (config.dev.accessKey) {
      const given = Buffer.from(String(req.headers['x-dev-key'] || ''));
      const want = Buffer.from(config.dev.accessKey);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
        return next(new HttpError(403, 'bad_dev_key', 'Неверный ключ тестового режима'));
      }
    }
    return next();
  };

  router.get('/status', (req, res) => {
    res.json({ available: isDevModeAllowed(config), env: config.appEnv });
  });

  router.post(
    '/enable-all-features',
    guard,
    limiter,
    requireAuth,
    asyncHandler(async (req, res) => {
      const now = Date.now();
      const expiresAt = new Date(now + config.dev.grantTtlHours * 3600 * 1000).toISOString();
      await store.saveDevGrant(req.user.id, { enabledAt: new Date(now).toISOString(), expiresAt });
      logger.warn(`DEV: all features enabled for user ${req.user.id} until ${expiresAt} (env=${config.appEnv})`);
      res.json({ ok: true, entitlements: await entitlements.resolve(req.user.id, { refresh: false }) });
    }),
  );

  router.post(
    '/disable-all-features',
    guard,
    limiter,
    requireAuth,
    asyncHandler(async (req, res) => {
      await store.deleteDevGrant(req.user.id);
      res.json({ ok: true, entitlements: await entitlements.resolve(req.user.id, { refresh: false }) });
    }),
  );

  return router;
}

module.exports = { createDevRouter };
