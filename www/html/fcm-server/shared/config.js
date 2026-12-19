'use strict';
/**
 * Единая конфигурация новых модулей (auth / indicators / ai-analytics / dev).
 *
 * Секреты читаются из .env внутри папок модулей:
 *   shared/.env, auth/.env, ai-analytics/.env, dev/.env
 * (см. .env.example рядом). Переменные окружения процесса (systemd
 * EnvironmentFile) имеют приоритет над .env — dotenv их не перезаписывает.
 *
 * Существующий fcm-server/.env и server.js НЕ читаются и НЕ изменяются.
 */
const fs = require('fs');
const path = require('path');
const { parseAccessCodes } = require('../auth/accessCodes');

const ROOT = path.resolve(__dirname, '..');
const ENV_DIRS = ['shared', 'auth', 'ai-analytics', 'dev'];

// Окружения, в которых разрешён тестовый режим / mock-покупки.
const NON_PRODUCTION_ENVS = ['development', 'staging', 'test'];
const KNOWN_ENVS = ['production', ...NON_PRODUCTION_ENVS];

function loadEnvFiles() {
  // dotenv уже есть в зависимостях (shared/package.json)
  const dotenv = require('dotenv');
  for (const dir of ENV_DIRS) {
    const file = path.join(ROOT, dir, '.env');
    if (fs.existsSync(file)) dotenv.config({ path: file });
  }
}

const bool = (v, def = false) => {
  if (v === undefined || v === null || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase());
};
const int = (v, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
};
const list = (v, def = []) =>
  v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : def;

/**
 * Чистая функция (удобна для тестов): env -> config.
 * Бросает Error при опасной/неполной конфигурации (fail closed).
 */
function loadConfig(env = process.env) {
  // По умолчанию окружение — production: безопасное значение.
  const appEnv = (env.APP_ENV || 'production').trim().toLowerCase();
  if (!KNOWN_ENVS.includes(appEnv)) {
    throw new Error(`APP_ENV должен быть одним из: ${KNOWN_ENVS.join(', ')} (получено "${appEnv}")`);
  }
  const isProduction = appEnv === 'production';

  const devModeEnabled = bool(env.DEV_MODE_ENABLED, false);
  if (isProduction && devModeEnabled) {
    throw new Error('DEV_MODE_ENABLED=true запрещён при APP_ENV=production');
  }

  const playMode = (env.PLAY_VALIDATION_MODE || 'google').trim().toLowerCase();
  if (!['google', 'mock'].includes(playMode)) {
    throw new Error('PLAY_VALIDATION_MODE должен быть google или mock');
  }
  if (isProduction && playMode === 'mock') {
    throw new Error('PLAY_VALIDATION_MODE=mock запрещён при APP_ENV=production');
  }

  let jwtSecret = env.AUTH_JWT_SECRET || '';
  if (jwtSecret && jwtSecret.length < 32) {
    throw new Error('AUTH_JWT_SECRET должен быть не короче 32 символов');
  }
  if (!jwtSecret) {
    if (isProduction) throw new Error('AUTH_JWT_SECRET обязателен при APP_ENV=production'); // TODO(secret)
    jwtSecret = require('crypto').randomBytes(32).toString('hex');
    console.warn('[config] AUTH_JWT_SECRET не задан: сгенерирован временный (токены сбросятся после рестарта)');
  }

  const cfg = {
    appEnv,
    isProduction,
    port: int(env.PORT, 3100),
    host: env.HOST || '127.0.0.1',

    auth: {
      jwtSecret,
      tokenTtlDays: int(env.AUTH_TOKEN_TTL_DAYS, 90),
      dbDriver: (env.AUTH_DB_DRIVER || 'file').toLowerCase(),
      // Лучше держать ВНЕ веб-корня (см. docs/premium-server-deployment.md)
      dbDir: env.AUTH_DB_DIR || path.join(ROOT, 'auth', 'db', 'data'),
    },

    play: {
      mode: playMode,
      packageName: env.GOOGLE_PLAY_PACKAGE_NAME || 'com.meridian.finance',
      productIds: list(env.GOOGLE_PLAY_PRODUCT_IDS, ['meridian_premium']),
      serviceAccountFile: env.GOOGLE_PLAY_SERVICE_ACCOUNT_FILE || '', // TODO(secret): путь к JSON ключу
      serviceAccountJson: env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '',
      reverifyMinutes: int(env.SUBSCRIPTION_REVERIFY_MINUTES, 60),
      rtdnSecret: env.PLAY_RTDN_SECRET || '', // TODO(secret): общий секрет для Pub/Sub push
      apiBase: env.GOOGLE_PLAY_API_BASE || 'https://androidpublisher.googleapis.com',
    },

    dev: {
      enabled: devModeEnabled,
      accessKey: env.DEV_ACCESS_KEY || '', // опционально: заголовок x-dev-key
      grantTtlHours: int(env.DEV_GRANT_TTL_HOURS, 24),
    },

    // Коды доступа к Premium (для проверяющих Google Play и тестировщиков), см. auth/accessCodes.js
    accessCodes: parseAccessCodes(env.PREMIUM_ACCESS_CODES, int(env.PREMIUM_ACCESS_CODE_DEFAULT_DAYS, 14)),

    ai: {
      llmEnabled: bool(env.AI_LLM_ENABLED, false),
      llmBaseUrl: (env.AI_LLM_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
      llmModel: env.AI_LLM_MODEL || 'llama-3.3-70b-versatile',
      llmApiKey: env.AI_LLM_API_KEY || '', // TODO(secret): ключ бесплатного провайдера
      llmTimeoutMs: int(env.AI_LLM_TIMEOUT_MS, 12000),
      cacheTtlSeconds: int(env.AI_CACHE_TTL_SECONDS, 600),
      maxCoins: int(env.AI_MAX_COINS, 10),
      rateLimitPerHour: int(env.AI_RATE_LIMIT_PER_HOUR, 20),
      marketDataUrls: list(env.AI_MARKET_DATA_URLS, [
        'https://api.binance.com',
        'https://data-api.binance.vision',
      ]),
    },

    limits: {
      anonymousPerHourPerIp: int(env.RATE_ANON_PER_HOUR, 60),
      apiPerMinutePerUser: int(env.RATE_API_PER_MINUTE, 120),
    },
  };

  return cfg;
}

module.exports = { loadConfig, loadEnvFiles, NON_PRODUCTION_ENVS, KNOWN_ENVS, ROOT };
