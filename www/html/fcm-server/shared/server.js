'use strict';
/**
 * Точка входа НОВОГО премиум-сервера (отдельный процесс, порт PORT=3100 по умолчанию).
 * Существующий fcm-server/server.js не затрагивается и продолжает работать как раньше.
 *
 *   node shared/server.js      (из каталога fcm-server)
 */
const { loadConfig, loadEnvFiles } = require('./config');

async function main() {
  loadEnvFiles();
  const config = loadConfig(); // fail closed: бросит при опасной конфигурации
  const { createLogger } = require('./http');
  const logger = createLogger('premium');
  const { createApp } = require('./app');
  const { app, store } = await createApp(config, { logger });

  const server = app.listen(config.port, config.host, () => {
    logger.info(
      `premium server listening on ${config.host}:${config.port} env=${config.appEnv} ` +
        `play=${config.play.mode} dev=${config.dev.enabled} db=${config.auth.dbDriver}`,
    );
    if (config.play.mode === 'mock') logger.warn('PLAY_VALIDATION_MODE=mock: покупки НЕ проверяются в Google');
    if (config.dev.enabled) logger.warn('DEV_MODE_ENABLED=true: тестовый режим включён (не для production)');
  });

  const shutdown = (sig) => {
    logger.info(`${sig}: shutting down`);
    server.close(async () => {
      try { await store.close(); } catch (e) { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  console.error('[premium] FATAL:', e.message);
  process.exit(1);
});
