'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadConfig } = require('../config');
const { isDevModeAllowed } = require('../../auth/devGuard');
const { makeEnv } = require('./helpers');

test('production по умолчанию, если APP_ENV не задан', () => {
  const c = loadConfig({ AUTH_JWT_SECRET: 'y'.repeat(40) });
  assert.equal(c.appEnv, 'production');
  assert.equal(isDevModeAllowed(c), false);
});

test('production + DEV_MODE_ENABLED=true => отказ запуска', () => {
  assert.throws(() => loadConfig({ APP_ENV: 'production', DEV_MODE_ENABLED: 'true', AUTH_JWT_SECRET: 'y'.repeat(40) }), /DEV_MODE_ENABLED/);
});

test('production + mock Play => отказ запуска', () => {
  assert.throws(() => loadConfig({ APP_ENV: 'production', PLAY_VALIDATION_MODE: 'mock', AUTH_JWT_SECRET: 'y'.repeat(40) }), /mock/);
});

test('production без секрета JWT => отказ', () => {
  assert.throws(() => loadConfig({ APP_ENV: 'production' }), /AUTH_JWT_SECRET/);
});

test('короткий секрет JWT => отказ', () => {
  assert.throws(() => loadConfig(makeEnv({ AUTH_JWT_SECRET: 'short' })), /32/);
});

test('неизвестное окружение => отказ', () => {
  assert.throws(() => loadConfig(makeEnv({ APP_ENV: 'prod' })), /APP_ENV/);
});

test('dev разрешён только при non-production + флаге', () => {
  assert.equal(isDevModeAllowed(loadConfig(makeEnv({ DEV_MODE_ENABLED: 'true' }))), true);
  assert.equal(isDevModeAllowed(loadConfig(makeEnv({ DEV_MODE_ENABLED: 'false' }))), false);
  assert.equal(isDevModeAllowed(loadConfig(makeEnv({ APP_ENV: 'staging', DEV_MODE_ENABLED: 'true' }))), true);
});
