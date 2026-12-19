'use strict';
const crypto = require('crypto');
const express = require('express');
const { HttpError, asyncHandler } = require('../../shared/http');
const { createRateLimiter, byUser, byIp } = require('../../shared/rateLimit');
const { findAccessCode } = require('../accessCodes');

/**
 *   GET  /api/subscription/status    -> { entitlements }
 *   POST /api/subscription/verify    { productId, purchaseToken }          (после покупки)
 *   POST /api/subscription/restore   { purchases: [{productId, purchaseToken}] }  (кнопка Restore)
 *   POST /api/subscription/redeem-code  { code }   (Premium по коду доступа, PREMIUM_ACCESS_CODES)
 *   POST /api/subscription/rtdn?secret=...   (Google Pub/Sub push, без пользовательской авторизации)
 */
function createSubscriptionRouter({ config, requireAuth, entitlements, subscriptions, store, logger, now = () => Date.now() }) {
  const router = express.Router();
  // Защита от перебора кодов: по IP и по пользователю
  const codeIpLimiter = createRateLimiter({ windowMs: 3600 * 1000, max: 30, keyFn: byIp, name: 'access-code-ip' });
  const codeUserLimiter = createRateLimiter({ windowMs: 3600 * 1000, max: 10, keyFn: byUser, name: 'access-code-user' });
  const limiter = createRateLimiter({ windowMs: 60000, max: 20, keyFn: byUser, name: 'subscription' });

  router.get(
    '/status',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ entitlements: await entitlements.resolve(req.user.id) });
    }),
  );

  router.post(
    '/verify',
    requireAuth,
    limiter,
    asyncHandler(async (req, res) => {
      const { productId, purchaseToken } = req.body || {};
      const rec = await subscriptions.verifyAndLink({ userId: req.user.id, productId, purchaseToken, source: 'purchase' });
      const e = await entitlements.resolve(req.user.id, { refresh: false });
      res.json({ ok: true, status: rec.status, entitlements: e });
    }),
  );

  router.post(
    '/restore',
    requireAuth,
    limiter,
    asyncHandler(async (req, res) => {
      const purchases = Array.isArray(req.body && req.body.purchases) ? req.body.purchases.slice(0, 10) : [];
      const results = [];
      for (const p of purchases) {
        try {
          const rec = await subscriptions.verifyAndLink({
            userId: req.user.id,
            productId: p && p.productId,
            purchaseToken: p && p.purchaseToken,
            source: 'restore',
          });
          results.push({ productId: rec.productId, status: rec.status, ok: true });
        } catch (e) {
          if (e instanceof HttpError && e.status >= 500) throw e; // Google недоступен — пусть клиент повторит
          results.push({ productId: p && p.productId, ok: false, error: e.code || 'error' });
        }
      }
      // Даже без purchases обновляем статус уже известных серверу подписок
      const e = await entitlements.resolve(req.user.id, { refresh: true });
      res.json({ ok: true, restored: results.filter((r) => r.ok).length, results, entitlements: e });
    }),
  );

  router.post(
    '/redeem-code',
    codeIpLimiter,
    requireAuth,
    codeUserLimiter,
    asyncHandler(async (req, res) => {
      const match = findAccessCode(config.accessCodes, req.body && req.body.code);
      if (!match) {
        // Сам код намеренно не логируем
        logger.warn(`access-code: invalid attempt user=${req.user.id}`);
        throw new HttpError(400, 'invalid_access_code', 'Invalid or expired access code');
      }
      const t = now();
      const expiresAt = new Date(t + match.days * 24 * 3600 * 1000).toISOString();
      await store.saveAccessGrant(req.user.id, { codeId: match.id, redeemedAt: new Date(t).toISOString(), expiresAt });
      logger.info(`access-code: redeemed user=${req.user.id} codeId=${match.id} until ${expiresAt}`);
      res.json({ ok: true, entitlements: await entitlements.resolve(req.user.id, { refresh: false }) });
    }),
  );

  router.post(
    '/rtdn',
    asyncHandler(async (req, res) => {
      const secret = config.play.rtdnSecret;
      const given = String(req.query.secret || '');
      const a = Buffer.from(given);
      const b = Buffer.from(secret);
      if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new HttpError(403, 'forbidden', 'forbidden');
      }
      let notification = null;
      try {
        const data = req.body && req.body.message && req.body.message.data;
        notification = data ? JSON.parse(Buffer.from(data, 'base64').toString('utf8')) : null;
      } catch {
        // мусор — подтверждаем, чтобы Pub/Sub не повторял бесконечно
        return res.status(204).end();
      }
      if (notification && notification.testNotification) logger.info('RTDN test notification received');
      await subscriptions.applyRtdn(notification); // ошибки -> 500 -> Pub/Sub повторит доставку
      return res.status(204).end();
    }),
  );

  return router;
}

module.exports = { createSubscriptionRouter };
