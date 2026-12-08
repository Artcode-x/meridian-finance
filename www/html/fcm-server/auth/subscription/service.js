'use strict';
/**
 * Серверная валидация покупок Google Play и хранение статуса подписки.
 */
const { HttpError } = require('../../shared/http');
const { sha256 } = require('../tokens');
const { OPEN_STATUSES } = require('../entitlements');

const TOKEN_RE = /^[\x21-\x7E]{8,4096}$/; // печатные ASCII без пробелов

function createSubscriptionService({ store, config, play, logger, now = () => Date.now() }) {
  const reverifyMs = config.play.reverifyMinutes * 60 * 1000;

  function toRecord(prev, { userId, purchaseToken, info }) {
    const iso = new Date(now()).toISOString();
    return {
      tokenHash: sha256(purchaseToken),
      userId,
      purchaseToken,
      productId: info.productId || (prev && prev.productId) || null,
      status: info.status,
      expiryTime: info.expiryTime,
      autoRenewing: info.autoRenewing,
      isTest: info.isTest,
      acknowledged: info.acknowledged,
      latestOrderId: info.latestOrderId,
      lastVerifiedAt: iso,
      createdAt: (prev && prev.createdAt) || iso,
      updatedAt: iso,
    };
  }

  /**
   * Проверяет покупку в Google и привязывает к пользователю.
   * @param {{userId: string, productId?: string, purchaseToken: string, source?: 'purchase'|'restore'}} p
   */
  async function verifyAndLink({ userId, productId, purchaseToken, source = 'purchase' }) {
    if (typeof purchaseToken !== 'string' || !TOKEN_RE.test(purchaseToken)) {
      throw new HttpError(400, 'bad_purchase_token', 'Некорректный purchaseToken');
    }
    if (productId !== undefined && !config.play.productIds.includes(productId)) {
      throw new HttpError(400, 'unknown_product', 'Неизвестный productId');
    }

    const info = await play.getSubscription(purchaseToken); // бросает HttpError при невалидном токене
    if (!info.productMatches) {
      throw new HttpError(400, 'unknown_product', 'Покупка не относится к продуктам этого приложения');
    }

    // Подтверждаем (acknowledge) в течение 3 суток, иначе Google вернёт деньги.
    if (!info.acknowledged && ['active', 'canceled', 'grace'].includes(info.status)) {
      info.acknowledged = await play.acknowledge(info.productId, purchaseToken);
    }

    const tokenHash = sha256(purchaseToken);
    const prev = await store.getSubscription(tokenHash);
    if (prev && prev.userId !== userId) {
      // Восстановление на другой установке того же Google-аккаунта: переносим привязку.
      logger.warn(`subscription ${tokenHash.slice(0, 8)} перенесена ${prev.userId} -> ${userId} (source=${source})`);
    }
    const rec = toRecord(prev, { userId, purchaseToken, info });
    await store.saveSubscription(rec);

    // Апгрейд/переподписка: старый токен заменён новым — гасим старый.
    if (info.linkedPurchaseToken) {
      const old = await store.getSubscription(sha256(info.linkedPurchaseToken));
      if (old && old.status !== 'expired') {
        await store.saveSubscription({ ...old, status: 'expired', updatedAt: new Date(now()).toISOString() });
      }
    }
    return rec;
  }

  /** Повторная проверка одной записи в Google. Ошибки сети не ломают ответ — остаётся сохранённый статус. */
  async function refreshRecord(rec) {
    try {
      const info = await play.getSubscription(rec.purchaseToken);
      const updated = toRecord(rec, { userId: rec.userId, purchaseToken: rec.purchaseToken, info });
      await store.saveSubscription(updated);
      return updated;
    } catch (e) {
      if (e instanceof HttpError && e.code === 'invalid_purchase_token') {
        // Токен больше не существует (возврат/удаление) — доступа нет.
        const dead = { ...rec, status: 'expired', lastVerifiedAt: new Date(now()).toISOString(), updatedAt: new Date(now()).toISOString() };
        await store.saveSubscription(dead);
        return dead;
      }
      logger.warn('refresh failed', rec.tokenHash.slice(0, 8), e.code || e.message);
      return rec;
    }
  }

  /** Освежает записи, которые давно не проверялись или у которых истёк срок. */
  async function refreshIfStale(subs) {
    const t = now();
    const out = [];
    for (const rec of subs) {
      const open = OPEN_STATUSES.includes(rec.status);
      const stale = t - Date.parse(rec.lastVerifiedAt || 0) > reverifyMs;
      const expired = rec.expiryTime && Date.parse(rec.expiryTime) <= t;
      out.push(open && (stale || expired) ? await refreshRecord(rec) : rec);
    }
    return out;
  }

  /** Обработка Real-time developer notification (Pub/Sub). Всегда сверяемся с Google, а не верим содержимому. */
  async function applyRtdn(notification) {
    if (!notification || notification.packageName !== config.play.packageName) return { handled: false, reason: 'other_package' };
    const n = notification.subscriptionNotification;
    if (!n || !n.purchaseToken) return { handled: false, reason: 'not_subscription' };
    const rec = await store.getSubscription(sha256(n.purchaseToken));
    if (!rec) return { handled: false, reason: 'unknown_token' }; // ещё не привязана к пользователю — подхватится при verify
    await refreshRecord(rec);
    return { handled: true };
  }

  return { verifyAndLink, refreshRecord, refreshIfStale, applyRtdn };
}

module.exports = { createSubscriptionService, TOKEN_RE };
