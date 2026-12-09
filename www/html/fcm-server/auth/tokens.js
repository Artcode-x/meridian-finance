'use strict';
/**
 * Минимальный JWT HS256 без внешних зависимостей.
 * Токен привязан к окружению (claim "env"): токен staging не принимается production и наоборот.
 */
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(s, 'base64url');
const AUD = 'meridian-premium';

function sign(payload, secret) {
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest();
  return `${header}.${body}.${b64u(sig)}`;
}

/** @returns {object|null} payload или null, если токен невалиден/просрочен */
function verify(token, secret, { env, now = Date.now() } = {}) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  let header;
  try {
    header = JSON.parse(fromB64u(h).toString('utf8'));
  } catch {
    return null;
  }
  if (!header || header.alg !== 'HS256') return null; // защита от alg=none
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${b}`).digest();
  const given = fromB64u(s);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let payload;
  try {
    payload = JSON.parse(fromB64u(b).toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || payload.aud !== AUD) return null;
  if (env && payload.env !== env) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null;
  if (typeof payload.sub !== 'string') return null;
  return payload;
}

function issueUserToken(userId, config, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const exp = iat + config.auth.tokenTtlDays * 86400;
  const token = sign({ sub: userId, aud: AUD, env: config.appEnv, iat, exp }, config.auth.jwtSecret);
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

module.exports = { sign, verify, issueUserToken, sha256 };
