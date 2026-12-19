'use strict';
/**
 * Хранилище auth/подписок.
 *
 * Реализация по умолчанию — JSON-файл (без нативных зависимостей, не трогает существующую MySQL).
 * Подходит для одного инстанса и небольшой нагрузки (тысячи пользователей).
 *
 * TODO(real-db): для продакшена подключить реальную БД — интерфейс ниже
 * (методы store.*) нужно реализовать поверх НОВОЙ базы/схемы, например MySQL
 * (см. auth/db/schema.sql). Существующую БД `crypto_alerts` не использовать.
 *
 * ВАЖНО: файл содержит purchaseToken'ы — держите AUTH_DB_DIR вне веб-корня, права 0700/0600.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class JsonFileStore {
  /** @param {{dir?: string|null}} opts dir=null — только память (тесты) */
  constructor({ dir = null } = {}) {
    this.dir = dir;
    this.file = dir ? path.join(dir, 'premium-data.json') : null;
    this.data = { version: 1, users: {}, installIndex: {}, subscriptions: {}, devGrants: {}, accessGrants: {} };
    this._queue = Promise.resolve();
  }

  async init() {
    if (!this.file) return this;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (fs.existsSync(this.file)) {
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    }
    return this;
  }

  _persist() {
    if (!this.file) return Promise.resolve();
    const snapshot = JSON.stringify(this.data);
    this._queue = this._queue.then(async () => {
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, { mode: 0o600 });
      await fs.promises.rename(tmp, this.file);
    });
    return this._queue;
  }

  // ---- users ----
  async getUserById(id) {
    return this.data.users[id] || null;
  }

  async findUserByInstallHash(hash) {
    const id = this.data.installIndex[hash];
    return id ? this.data.users[id] || null : null;
  }

  async createUser({ installHash }) {
    const now = new Date().toISOString();
    const user = { id: crypto.randomUUID(), createdAt: now, lastSeenAt: now };
    this.data.users[user.id] = user;
    this.data.installIndex[installHash] = user.id;
    await this._persist();
    return user;
  }

  async touchUser(id) {
    const u = this.data.users[id];
    if (!u) return;
    u.lastSeenAt = new Date().toISOString();
    await this._persist();
  }

  // ---- subscriptions (ключ — sha256(purchaseToken)) ----
  async getSubscription(tokenHash) {
    return this.data.subscriptions[tokenHash] || null;
  }

  async listSubscriptionsByUser(userId) {
    return Object.values(this.data.subscriptions).filter((s) => s.userId === userId);
  }

  async saveSubscription(rec) {
    this.data.subscriptions[rec.tokenHash] = { ...rec };
    await this._persist();
    return rec;
  }

  // ---- dev grants (только non-production) ----
  async getDevGrant(userId) {
    return this.data.devGrants[userId] || null;
  }

  async saveDevGrant(userId, grant) {
    this.data.devGrants[userId] = grant;
    await this._persist();
    return grant;
  }

  async deleteDevGrant(userId) {
    delete this.data.devGrants[userId];
    await this._persist();
  }

  // ---- access-code grants (Premium по коду доступа; работают и в production) ----
  async getAccessGrant(userId) {
    return this.data.accessGrants[userId] || null;
  }

  async saveAccessGrant(userId, grant) {
    this.data.accessGrants[userId] = grant;
    await this._persist();
    return grant;
  }

  async close() {
    await this._queue;
  }
}

module.exports = { JsonFileStore };
