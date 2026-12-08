'use strict';
const crypto = require('crypto');
const express = require('express');
const { HttpError, asyncHandler } = require('../../shared/http');
const { createRateLimiter, byUser } = require('../../shared/rateLimit');

/**
 *   GET  /api/subscription/status    -> { entitlements }
 *   POST /api/subscription/verify    { productId, purchaseToken }          (после покупки)
 *   POST /api/subscription/restore   { purchases: [{productId, purchaseToken}] }  (кнопка Restore)
 *   POST /api/subscription/rtdn?secret=...   (Google Pub/Sub push, без пользовательской авторизации)
 */
function createSubscriptionRouter({ config, requireAuth, entitlements, subscriptions, logger }) {
  const router = express.Router();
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
