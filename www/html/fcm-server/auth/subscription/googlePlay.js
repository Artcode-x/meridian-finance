'use strict';
/**
 * Клиент Google Play Developer API (androidpublisher v3) без внешних SDK:
 * OAuth2 service-account (JWT RS256) на встроенном crypto + axios.
 *
 * Используемые методы:
 *   GET  /androidpublisher/v3/applications/{pkg}/purchases/subscriptionsv2/tokens/{token}
 *   POST /androidpublisher/v3/applications/{pkg}/purchases/subscriptions/{productId}/tokens/{token}:acknowledge
 *
 * TODO(secret): service account JSON (GOOGLE_PLAY_SERVICE_ACCOUNT_FILE) нужно создать в
 * Google Cloud и выдать ему права в Play Console (Users and permissions) — см. docs/subscriptions-google-play.md.
 */
const crypto = require('crypto');
const fs = require('fs');
const axios = require('axios');
const { HttpError } = require('../../shared/http');
const { STATE_MAP } = require('../entitlements');

const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const b64u = (b) => Buffer.from(b).toString('base64url');

function loadServiceAccount(config) {
  const { serviceAccountJson, serviceAccountFile } = config.play;
  const raw = serviceAccountJson || (serviceAccountFile ? fs.readFileSync(serviceAccountFile, 'utf8') : '');
  if (!raw) return null;
  const sa = JSON.parse(raw);
  if (!sa.client_email || !sa.private_key) throw new Error('service account JSON: нет client_email/private_key');
  return sa;
}

/** Приводит ответ subscriptionsv2 к внутренней форме. */
function normalizeV2(resp, allowedProductIds) {
  const items = Array.isArray(resp.lineItems) ? resp.lineItems : [];
  const item = items.find((i) => allowedProductIds.includes(i.productId)) || items[0] || {};
  const status = STATE_MAP[resp.subscriptionState] || 'unknown';
  return {
    status,
    productId: item.productId || null,
    expiryTime: item.expiryTime || null,
    autoRenewing: !!(item.autoRenewingPlan && item.autoRenewingPlan.autoRenewEnabled),
    acknowledged: resp.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    latestOrderId: resp.latestOrderId || null,
    startTime: resp.startTime || null,
    isTest: !!resp.testPurchase,
    obfuscatedAccountId: (resp.externalAccountIdentifiers || {}).obfuscatedExternalAccountId || null,
    linkedPurchaseToken: resp.linkedPurchaseToken || null,
    productMatches: items.some((i) => allowedProductIds.includes(i.productId)),
  };
}

function createGooglePlayClient(config, { http = axios, now = () => Date.now() } = {}) {
  const sa = loadServiceAccount(config);
  if (!sa) throw new Error('Не задан GOOGLE_PLAY_SERVICE_ACCOUNT_FILE / GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'); // TODO(secret)
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  let cached = null; // { token, expiresAt }

  async function getAccessToken() {
    if (cached && cached.expiresAt - 60000 > now()) return cached.token;
    const iat = Math.floor(now() / 1000);
    const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64u(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat, exp: iat + 3600 }));
    const signature = crypto.createSign('RSA-SHA256').update(`${header}.${claims}`).sign(sa.private_key);
    const assertion = `${header}.${claims}.${b64u(signature)}`;
    try {
      const r = await http.post(
        tokenUri,
        new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 },
      );
      cached = { token: r.data.access_token, expiresAt: now() + (r.data.expires_in || 3600) * 1000 };
      return cached.token;
    } catch (e) {
      throw new HttpError(502, 'play_auth_failed', 'Не удалось авторизоваться в Google Play API');
    }
  }

  const base = () => `${config.play.apiBase}/androidpublisher/v3/applications/${encodeURIComponent(config.play.packageName)}`;

  function mapGoogleError(e) {
    const st = e && e.response && e.response.status;
    if (st === 404 || st === 410 || st === 400) {
      return new HttpError(400, 'invalid_purchase_token', 'Покупка не найдена или токен недействителен');
    }
    if (st === 401 || st === 403) {
      // Конфигурация: у service account нет прав в Play Console
      return new HttpError(502, 'play_api_forbidden', 'Нет доступа к Google Play API (проверьте права service account)');
    }
    return new HttpError(502, 'play_api_unavailable', 'Google Play API временно недоступен');
  }

  return {
    mode: 'google',
    async getSubscription(purchaseToken) {
      const at = await getAccessToken();
      try {
        const r = await http.get(`${base()}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`, {
          headers: { Authorization: `Bearer ${at}` },
          timeout: 10000,
        });
        return normalizeV2(r.data, config.play.productIds);
      } catch (e) {
        throw mapGoogleError(e);
      }
    },
    async acknowledge(productId, purchaseToken) {
      const at = await getAccessToken();
      try {
        await http.post(
          `${base()}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
          {},
          { headers: { Authorization: `Bearer ${at}` }, timeout: 10000 },
        );
        return true;
      } catch (e) {
        // "already acknowledged" и прочее не должны ронять проверку покупки
        return false;
      }
    },
  };
}

/**
 * Mock-провайдер для staging/development/test (в production запрещён в loadConfig).
 * Формат токена: mock_<state>[_exp<секунды>]_<что угодно>
 *   state: active | canceled | grace | onhold | paused | expired | pending | invalid
 *   mock_active_xxx          -> active, +30 дней
 *   mock_active_exp90_xxx    -> active, истекает через 90 секунд
 *   mock_expired_xxx         -> истекла вчера
 */
function createMockPlayClient(config, { now = () => Date.now() } = {}) {
  const re = /^mock_(active|canceled|grace|onhold|paused|expired|pending|invalid)(?:_exp(-?\d+))?_/;
  const stateToStatus = { active: 'active', canceled: 'canceled', grace: 'grace', onhold: 'on_hold', paused: 'paused', expired: 'expired', pending: 'pending' };
  return {
    mode: 'mock',
    async getSubscription(purchaseToken) {
      const m = re.exec(purchaseToken);
      if (!m || m[1] === 'invalid') throw new HttpError(400, 'invalid_purchase_token', 'Покупка не найдена или токен недействителен');
      const state = m[1];
      let ttl = m[2] !== undefined ? parseInt(m[2], 10) * 1000 : state === 'expired' ? -86400000 : 30 * 86400000;
      return {
        status: stateToStatus[state],
        productId: config.play.productIds[0],
        expiryTime: new Date(now() + ttl).toISOString(),
        autoRenewing: state === 'active' || state === 'grace',
        acknowledged: true,
        latestOrderId: `MOCK.${purchaseToken.slice(-8)}`,
        startTime: new Date(now()).toISOString(),
        isTest: true,
        obfuscatedAccountId: null,
        linkedPurchaseToken: null,
        productMatches: true,
      };
    },
    async acknowledge() {
      return true;
    },
  };
}

function createPlayClient(config, opts) {
  return config.play.mode === 'mock' ? createMockPlayClient(config, opts) : createGooglePlayClient(config, opts);
}

module.exports = { createPlayClient, createGooglePlayClient, createMockPlayClient, normalizeV2 };
