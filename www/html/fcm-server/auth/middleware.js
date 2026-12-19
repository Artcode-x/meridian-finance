'use strict';
const { HttpError, asyncHandler } = require('../shared/http');
const { verify } = require('./tokens');

/** Bearer-аутентификация. Кладёт req.user = { id } */
function createRequireAuth({ store, config }) {
  return asyncHandler(async (req, res, next) => {
    const h = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(h);
    if (!m) throw new HttpError(401, 'unauthorized', 'Требуется авторизация');
    const payload = verify(m[1], config.auth.jwtSecret, { env: config.appEnv });
    if (!payload) throw new HttpError(401, 'invalid_token', 'Токен недействителен или просрочен');
    const user = await store.getUserById(payload.sub);
    if (!user) throw new HttpError(401, 'unknown_user', 'Пользователь не найден');
    req.user = { id: user.id };
    next();
  });
}

/**
 * Серверный gating. 402 = нужна подписка.
 * @param {'premium'|'aiAnalysis'} feature
 */
function createRequireEntitlement({ entitlements }) {
  return (feature = 'premium') =>
    asyncHandler(async (req, res, next) => {
      const e = await entitlements.resolve(req.user.id);
      req.entitlements = e;
      const ok = feature === 'aiAnalysis' ? e.features.aiAnalysis : e.premium;
      if (!ok) {
        throw new HttpError(402, 'subscription_required', 'Эта функция доступна по подписке', {
          feature,
          subscription: e.subscription,
        });
      }
      next();
    });
}

module.exports = { createRequireAuth, createRequireEntitlement };
