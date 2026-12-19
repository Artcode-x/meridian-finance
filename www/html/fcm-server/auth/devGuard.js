'use strict';
/**
 * Единственная точка решения "разрешён ли тестовый режим".
 * Используется и в dev-роутах, и в расчёте entitlements (defense in depth):
 * даже если dev-грант каким-то образом окажется в БД production, он будет проигнорирован.
 *
 * Условия (все сразу):
 *   1) APP_ENV ∈ {development, staging, test}
 *   2) DEV_MODE_ENABLED=true
 * В loadConfig() production + DEV_MODE_ENABLED=true вообще не стартует.
 */
const { NON_PRODUCTION_ENVS } = require('../shared/config');

function isDevModeAllowed(config) {
  return (
    !config.isProduction &&
    NON_PRODUCTION_ENVS.includes(config.appEnv) &&
    config.dev.enabled === true
  );
}

module.exports = { isDevModeAllowed };
