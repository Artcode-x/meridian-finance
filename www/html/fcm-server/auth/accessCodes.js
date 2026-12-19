'use strict';
/**
 * Коды доступа к Premium (для проверяющих Google Play, партнёров, тестировщиков).
 *
 * В отличие от dev-режима, работают и в production, но:
 *   - коды задаются ТОЛЬКО в окружении сервера (PREMIUM_ACCESS_CODES), в клиенте их нет;
 *   - каждый код даёт Premium на ограниченное число дней с момента ввода;
 *   - удаление кода из конфигурации сразу отзывает все выданные по нему доступы;
 *   - ввод кода ограничен по частоте (защита от перебора), код нигде не логируется.
 *
 * Формат: PREMIUM_ACCESS_CODES="REVIEW-AB12-CD34-EF56:14,PARTNER-XYZ...:30"   (код[:дней])
 */
const crypto = require('crypto');

const MIN_CODE_LENGTH = 12; // после нормализации
const MAX_DAYS = 365;

/** Регистр, дефисы и пробелы при вводе не важны. */
function normalizeCode(input) {
  return String(input == null ? '' : input).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

/** @returns {{id: string, digest: Buffer, days: number}[]} */
function parseAccessCodes(raw, defaultDays = 14) {
  if (!raw || !String(raw).trim()) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(raw).split(',')) {
    const item = part.trim();
    if (!item) continue;
    const idx = item.lastIndexOf(':');
    const codePart = idx === -1 ? item : item.slice(0, idx);
    const daysPart = idx === -1 ? null : item.slice(idx + 1).trim();
    const code = normalizeCode(codePart);
    if (code.length < MIN_CODE_LENGTH) {
      throw new Error(`PREMIUM_ACCESS_CODES: код слишком короткий (минимум ${MIN_CODE_LENGTH} букв/цифр)`);
    }
    let days = defaultDays;
    if (daysPart !== null) {
      days = parseInt(daysPart, 10);
      if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) {
        throw new Error(`PREMIUM_ACCESS_CODES: срок должен быть от 1 до ${MAX_DAYS} дней`);
      }
    }
    if (seen.has(code)) continue;
    seen.add(code);
    const digest = sha256(`access-code:${code}`);
    out.push({ id: digest.toString('hex').slice(0, 16), digest, days });
  }
  return out;
}

/** Поиск кода за постоянное время (без раннего выхода). */
function findAccessCode(codes, input) {
  const normalized = normalizeCode(input);
  if (!normalized || normalized.length > 128) return null;
  const given = sha256(`access-code:${normalized}`);
  let found = null;
  for (const c of codes || []) {
    if (crypto.timingSafeEqual(given, c.digest)) found = c;
  }
  return found;
}

module.exports = { normalizeCode, parseAccessCodes, findAccessCode, MIN_CODE_LENGTH, MAX_DAYS };
