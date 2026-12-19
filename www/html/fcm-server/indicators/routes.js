'use strict';
const express = require('express');
const { HttpError, asyncHandler } = require('../shared/http');
const { createRateLimiter, byUser } = require('../shared/rateLimit');
const C = require('./catalog');
const { computeIndicators } = require('./service');

/**
 *   GET  /api/indicators/allowed   -> каталог + какие индикаторы доступны пользователю
 *   POST /api/indicators/compute   { indicators: ['nw','ma',...], candles: [...], params?: {nw:{bandwidth,mult}, ma:{mode}} }
 *
 * Gating — только по серверным entitlements. Недоступный индикатор => 402 subscription_required.
 */
function createIndicatorsRouter({ requireAuth, entitlements }) {
  const router = express.Router();
  const limiter = createRateLimiter({ windowMs: 60000, max: 120, keyFn: byUser, name: 'indicators' });

  router.get(
    '/allowed',
    requireAuth,
    asyncHandler(async (req, res) => {
      const e = await entitlements.resolve(req.user.id);
      const allowed = new Set(e.features.indicators);
      res.json({
        premium: e.premium,
        source: e.source,
        indicators: C.INDICATORS.map((i) => ({
          id: i.id,
          label: i.label,
          name: i.name,
          serverCompute: i.serverCompute,
          allowed: allowed.has(i.id),
        })),
        defaults: { nw: C.NW_DEFAULTS, maMode: C.MA_DEFAULT_MODE },
        maxCandles: C.MAX_CANDLES,
      });
    }),
  );

  router.post(
    '/compute',
    requireAuth,
    limiter,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const ids = Array.isArray(body.indicators) ? [...new Set(body.indicators)] : [];
      if (!ids.length || ids.some((id) => !C.INDICATOR_IDS.includes(id))) {
        throw new HttpError(400, 'bad_indicators', `indicators: непустой список из ${C.INDICATOR_IDS.join(', ')}`);
      }
      const e = await entitlements.resolve(req.user.id);
      const denied = ids.filter((id) => !e.features.indicators.includes(id));
      if (denied.length) {
        throw new HttpError(402, 'subscription_required', 'Индикаторы доступны по подписке', {
          feature: 'indicators',
          denied,
          subscription: e.subscription,
        });
      }
      const out = computeIndicators(ids, body.candles, body.params || {});
      res.json({ source: e.source, ...out });
    }),
  );

  return router;
}

module.exports = { createIndicatorsRouter };
