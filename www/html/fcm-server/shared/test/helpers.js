'use strict';
const http = require('http');
const { loadConfig } = require('../config');
const { createApp } = require('../app');
const { silentLogger } = require('../http');

const SECRET = 'x'.repeat(40);

function makeEnv(extra = {}) {
  return {
    APP_ENV: 'test',
    AUTH_JWT_SECRET: SECRET,
    AUTH_DB_DRIVER: 'memory',
    PLAY_VALIDATION_MODE: 'mock',
    DEV_MODE_ENABLED: 'false',
    PLAY_RTDN_SECRET: 'rtdn-secret',
    ...extra,
  };
}

/** Детерминированные свечи для market data / индикаторов */
function makeKlines(n = 300, start = 100) {
  const out = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    p *= 1 + 0.004 * Math.sin(i / 7) + 0.001;
    const t = 1700000000000 + i * 3600000;
    out.push([t, String(p), String(p * 1.01), String(p * 0.99), String(p * 1.002), String(1000 + i)]);
  }
  return out;
}

/** Подменный axios для market data / LLM */
function fakeHttp({ failMarket = false, llm = null } = {}) {
  const calls = { market: 0, llm: 0 };
  return {
    calls,
    async get(url) {
      calls.market++;
      if (failMarket) throw new Error('network down');
      return { data: makeKlines() };
    },
    async post(url, body) {
      calls.llm++;
      if (!llm) throw new Error('llm down');
      return { data: { choices: [{ message: { content: JSON.stringify(llm) } }] } };
    },
  };
}

async function start(envExtra = {}, overrides = {}) {
  const config = loadConfig(makeEnv(envExtra));
  const ctx = await createApp(config, { logger: silentLogger, ...overrides });
  const server = await new Promise((resolve) => {
    const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, headers } = {}) {
    return new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(
        base + path,
        {
          method,
          headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(data ? { 'content-length': Buffer.byteLength(data) } : {}),
            ...(headers || {}),
          },
        },
        (res) => {
          let buf = '';
          res.on('data', (c) => (buf += c));
          res.on('end', () => {
            let json = null;
            try { json = buf ? JSON.parse(buf) : null; } catch { /* not json */ }
            resolve({ status: res.statusCode, body: json });
          });
        },
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  let n = 0;
  async function newUser() {
    n++;
    const installId = `install_${String(n).padStart(4, '0')}_${'a'.repeat(16)}`;
    const r = await call('POST', '/api/auth/anonymous', { body: { installId } });
    return r.body.token;
  }

  return { config, ctx, server, call, newUser, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { start, makeEnv, makeKlines, fakeHttp, SECRET };
