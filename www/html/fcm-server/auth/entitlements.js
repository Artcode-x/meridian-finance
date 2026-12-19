'use strict';
/**
 * Entitlements — единственный источник истины о доступе.
 * Клиент НИКОГДА не решает сам: он только показывает то, что вернул сервер.
 *
 * Источники доступа:
 *   - subscription: проверенная через Google Play подписка (статус хранится на сервере)
 *   - code: Premium по коду доступа (PREMIUM_ACCESS_CODES; для проверяющих Google Play/тестировщиков)
 *   - dev: тестовый грант (только non-production, см. devGuard.js)
 */
const { INDICATOR_IDS } = require('../indicators/catalog');
const { isDevModeAllowed } = require('./devGuard');

// Состояния Google (subscriptionsv2) -> внутренние статусы
const STATE_MAP = {
  SUBSCRIPTION_STATE_ACTIVE: 'active',
  SUBSCRIPTION_STATE_CANCELED: 'canceled', // отменена, но оплаченный период ещё идёт
  SUBSCRIPTION_STATE_IN_GRACE_PERIOD: 'grace',
  SUBSCRIPTION_STATE_ON_HOLD: 'on_hold', // платёж не прошёл, доступа нет
  SUBSCRIPTION_STATE_PAUSED: 'paused',
  SUBSCRIPTION_STATE_EXPIRED: 'expired',
  SUBSCRIPTION_STATE_PENDING: 'pending', // ожидается оплата
  SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED: 'expired',
};

const ACCESS_STATUSES = ['active', 'canceled', 'grace'];
const OPEN_STATUSES = ['active', 'canceled', 'grace', 'on_hold', 'paused', 'pending']; // ещё не терминальные

const GRACE_MAX_UNVERIFIED_MS = 24 * 3600 * 1000;

/** Даёт ли запись подписки доступ прямо сейчас. */
function subscriptionGrantsAccess(rec, now = Date.now()) {
  if (!rec || !ACCESS_STATUSES.includes(rec.status)) return false;
  const exp = rec.expiryTime ? Date.parse(rec.expiryTime) : 0;
  if (rec.status === 'grace') {
    // В grace-периоде expiryTime уже может быть в прошлом; доверяем состоянию Google,
    // но только если оно подтверждалось недавно.
    return now - Date.parse(rec.lastVerifiedAt || 0) < GRACE_MAX_UNVERIFIED_MS;
  }
  return exp > now;
}

function pickBestSubscription(subs, now) {
  if (!subs.length) return null;
  const granting = subs.filter((s) => subscriptionGrantsAccess(s, now));
  const pool = granting.length ? granting : subs;
  return pool.slice().sort((a, b) => Date.parse(b.expiryTime || 0) - Date.parse(a.expiryTime || 0))[0];
}

function publicSubscription(rec, now) {
  if (!rec) return null;
  return {
    status: rec.status,
    productId: rec.productId,
    expiryTime: rec.expiryTime || null,
    autoRenewing: !!rec.autoRenewing,
    willRenew: !!rec.autoRenewing && ACCESS_STATUSES.includes(rec.status),
    isTestPurchase: !!rec.isTest,
    hasAccess: subscriptionGrantsAccess(rec, now),
    lastVerifiedAt: rec.lastVerifiedAt || null,
  };
}

/**
 * Чистая функция сборки entitlements.
 * @param {{subs: object[], devGrant: object|null, config: object, now?: number}} p
 */
function buildEntitlements({ subs, devGrant, accessGrant = null, config, now = Date.now() }) {
  const best = pickBestSubscription(subs || [], now);
  const subActive = subscriptionGrantsAccess(best, now);

  const devAllowed = isDevModeAllowed(config);
  const devActive = !!(
    devAllowed &&
    devGrant &&
    Date.parse(devGrant.expiresAt) > now
  );

  // Доступ по коду действует, пока код всё ещё есть в конфигурации (удалили код = отозвали доступ)
  const codeActive = !!(
    accessGrant &&
    Date.parse(accessGrant.expiresAt) > now &&
    (config.accessCodes || []).some((c) => c.id === accessGrant.codeId)
  );

  const premium = subActive || codeActive || devActive;
  return {
    premium,
    source: subActive ? 'subscription' : codeActive ? 'code' : devActive ? 'dev' : null,
    features: {
      aiAnalysis: premium,
      indicators: premium ? INDICATOR_IDS.slice() : [],
    },
    subscription: publicSubscription(best, now),
    accessCode: codeActive ? { expiresAt: accessGrant.expiresAt } : null,
    dev: devActive ? { enabled: true, expiresAt: devGrant.expiresAt } : null,
    env: config.appEnv,
    devModeAvailable: devAllowed,
    productIds: config.play.productIds,
    serverTime: new Date(now).toISOString(),
  };
}

/**
 * Сервис: загружает данные пользователя, при необходимости освежает статус в Google и строит entitlements.
 * @param {{store: object, config: object, subscriptions: {refreshIfStale: Function}, now?: Function}} deps
 */
function createEntitlementService({ store, config, subscriptions, now = () => Date.now() }) {
  async function resolve(userId, { refresh = true } = {}) {
    let subs = await store.listSubscriptionsByUser(userId);
    if (refresh && subscriptions) {
      subs = await subscriptions.refreshIfStale(subs);
    }
    const devGrant = await store.getDevGrant(userId);
    const accessGrant = await store.getAccessGrant(userId);
    return buildEntitlements({ subs, devGrant, accessGrant, config, now: now() });
  }

  /** Быстрая проверка для gating-middleware. */
  async function has(userId, feature) {
    const e = await resolve(userId);
    if (feature === 'aiAnalysis') return e.features.aiAnalysis;
    return e.premium;
  }

  return { resolve, has };
}

module.exports = {
  STATE_MAP,
  ACCESS_STATUSES,
  OPEN_STATUSES,
  subscriptionGrantsAccess,
  buildEntitlements,
  createEntitlementService,
};
