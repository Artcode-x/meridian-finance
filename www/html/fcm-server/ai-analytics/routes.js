'use strict';
const express = require('express');
const { HttpError, asyncHandler } = require('../shared/http');
const { createRateLimiter, byUser } = require('../shared/rateLimit');
const { HORIZONS } = require('./service');

const SYMBOL_RE = /^[A-Z0-9]{2,12}$/;

/**
 *   POST /api/portfolio/ai-analysis
 *   body: { coins: [{ id?, symbol, prices?: number[], value?: number }], horizons?: ['24h','7d'], lang?: 'en'|'ru' }
 *   402 subscription_required — нет подписки/теста; 200 — результат или корректный fallback
 *
 * Список монет присылает клиент (избранное хранится на устройстве; на сервере портфеля нет).
 */
function createAiRouter({ config, requireAuth, requireEntitlement, ai, logger }) {
  const router = express.Router();
  const limiter = createRateLimiter({
    windowMs: 3600 * 1000,
    max: config.ai.rateLimitPerHour,
    keyFn: byUser,
    name: 'ai-analysis',
  });

  router.post(
    '/ai-analysis',
    requireAuth,
    requireEntitlement('aiAnalysis'), // серверный gating
    limiter,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      if (!Array.isArray(body.coins) || body.coins.length === 0) {
        throw new HttpError(400, 'bad_coins', 'coins: непустой массив');
      }
      if (body.coins.length > config.ai.maxCoins) {
        throw new HttpError(400, 'too_many_coins', `Максимум ${config.ai.maxCoins} монет за запрос`);
      }
      const seen = new Set();
      const coins = [];
      for (const c of body.coins) {
        const symbol = String((c && c.symbol) || '').toUpperCase();
        if (!SYMBOL_RE.test(symbol)) throw new HttpError(400, 'bad_symbol', `Некорректный symbol: ${symbol.slice(0, 16)}`);
        if (seen.has(symbol)) continue;
        seen.add(symbol);
        const prices = Array.isArray(c.prices) ? c.prices.slice(-400) : undefined;
        // value — условная стоимость позиции (любая валюта), нужна только для расчёта долей; не хранится
        const v = Number(c.value);
        const value = Number.isFinite(v) && v > 0 && v < 1e15 ? v : undefined;
        coins.push({ id: typeof c.id === 'string' ? c.id.slice(0, 64) : undefined, symbol, prices, value });
      }
      const horizons = Array.isArray(body.horizons) ? body.horizons.filter((h) => HORIZONS[h]) : undefined;
      const lang = body.lang === 'ru' ? 'ru' : 'en';

      try {
        res.json(await ai.analyze({ coins, horizons, lang }));
      } catch (e) {
        // Последний рубеж fallback: клиент получает понятный ответ, а не 500
        logger.error('ai-analysis failed', e && e.stack ? e.stack : e);
        res.status(503).json({
          error: 'ai_unavailable',
          fallback: true,
          message: 'AI-аналитика временно недоступна, попробуйте позже',
        });
      }
    }),
  );

  return router;
}

module.exports = { createAiRouter };
