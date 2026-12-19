'use strict';
/**
 * Сборка Express-приложения премиум-сервера (без listen — удобно для тестов).
 * Маршруты монтируются по тем же путям, которые nginx проксирует на этот процесс.
 */
const express = require('express');
const { errorMiddleware, createLogger } = require('./http');
const { createStore } = require('../auth/db');
const { createRequireAuth, createRequireEntitlement } = require('../auth/middleware');
const { createEntitlementService } = require('../auth/entitlements');
const { createAuthRouter } = require('../auth/routes');
const { createPlayClient } = require('../auth/subscription/googlePlay');
const { createSubscriptionService } = require('../auth/subscription/service');
const { createSubscriptionRouter } = require('../auth/subscription/routes');
const { createIndicatorsRouter } = require('../indicators/routes');
const { createAiService } = require('../ai-analytics/service');
const { createAiRouter } = require('../ai-analytics/routes');
const { createDevRouter } = require('../dev/routes');

/**
 * @param {object} config результат loadConfig()
 * @param {{store?: object, play?: object, http?: object, logger?: object, now?: Function}} [overrides] подмены для тестов
 */
async function createApp(config, overrides = {}) {
  const logger = overrides.logger || createLogger('premium');
  const store = overrides.store || (await createStore(config));
  const play = overrides.play || createPlayClient(config, { logger });
  const now = overrides.now || (() => Date.now());

  const subscriptions = createSubscriptionService({ store, config, play, logger, now });
  const entitlements = createEntitlementService({ store, config, subscriptions, now });
  const requireAuth = createRequireAuth({ store, config });
  const requireEntitlement = createRequireEntitlement({ entitlements });
  const ai = createAiService({ config, logger, http: overrides.http, now });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // за nginx: берём реальный IP из X-Forwarded-For (один прокси)
  app.use(express.json({ limit: '512kb' }));
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/premium/health', (req, res) => res.json({ ok: true, env: config.appEnv }));

  app.use('/api/auth', createAuthRouter({ store, config, requireAuth }));
  app.use(
    '/api/subscription',
    createSubscriptionRouter({ config, requireAuth, entitlements, subscriptions, store, logger, now }),
  );
  app.use('/api/indicators', createIndicatorsRouter({ requireAuth, entitlements }));
  app.use('/api/portfolio', createAiRouter({ config, requireAuth, requireEntitlement, ai, logger }));
  app.use('/api/dev', createDevRouter({ config, requireAuth, store, entitlements, logger }));

  app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'Маршрут не найден' }));
  app.use(errorMiddleware(logger));

  return { app, store, entitlements, subscriptions, logger };
}

module.exports = { createApp };
