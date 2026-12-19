'use strict';
const { JsonFileStore } = require('./store');

/** Фабрика хранилища. */
async function createStore(config) {
  const driver = config.auth.dbDriver;
  if (driver === 'memory') return new JsonFileStore({ dir: null }).init();
  if (driver === 'file') return new JsonFileStore({ dir: config.auth.dbDir }).init();
  // TODO(real-db): driver === 'mysql' — реализовать MysqlStore с тем же интерфейсом (см. schema.sql)
  throw new Error(`AUTH_DB_DRIVER="${driver}" не реализован (доступно: file, memory)`);
}

module.exports = { createStore };
