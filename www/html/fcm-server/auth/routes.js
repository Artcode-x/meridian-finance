'use strict';
const express = require('express');
const { HttpError, asyncHandler } = require('../shared/http');
const { createRateLimiter, byIp } = require('../shared/rateLimit');
const { issueUserToken, sha256 } = require('./tokens');

const INSTALL_ID_RE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Анонимная авторизация по installId (генерируется приложением при первом запуске).
 *   POST /api/auth/anonymous  { installId }  -> { token, userId, expiresAt, env }
 *   GET  /api/auth/me                         -> { userId, createdAt }
 *
 * Аккаунт нужен только чтобы привязать подписку к устройству/установке.
 * Источник истины о покупке — Google Play (восстановление работает и после переустановки,
 * см. POST /api/subscription/restore).
 */
function createAuthRouter({ store, config, requireAuth }) {
  const router = express.Router();
  const anonLimiter = createRateLimiter({
    windowMs: 3600 * 1000,
    max: config.limits.anonymousPerHourPerIp,
    keyFn: byIp,
    name: 'auth-anonymous',
  });

  router.post(
    '/anonymous',
    anonLimiter,
    asyncHandler(async (req, res) => {
      const installId = req.body && req.body.installId;
      if (typeof installId !== 'string' || !INSTALL_ID_RE.test(installId)) {
        throw new HttpError(400, 'bad_install_id', 'installId: 16-128 символов [A-Za-z0-9_-]');
      }
      const installHash = sha256(`install:${installId}`);
      let user = await store.findUserByInstallHash(installHash);
      if (!user) user = await store.createUser({ installHash });
      else await store.touchUser(user.id);
      const { token, expiresAt } = issueUserToken(user.id, config);
      res.json({ token, userId: user.id, expiresAt, env: config.appEnv });
    }),
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await store.getUserById(req.user.id);
      res.json({ userId: user.id, createdAt: user.createdAt });
    }),
  );

  return router;
}

module.exports = { createAuthRouter, INSTALL_ID_RE };
