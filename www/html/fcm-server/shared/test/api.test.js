'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { start, makeKlines, fakeHttp } = require('./helpers');

const candles = () =>
  makeKlines(200).map((k) => ({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));

test('auth: anonymous -> token, /me; плохой installId; без токена 401', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/api/auth/anonymous', { body: { installId: 'bad' } })).status, 400);
    const t = await s.newUser();
    const me = await s.call('GET', '/api/auth/me', { token: t });
    assert.equal(me.status, 200);
    assert.equal((await s.call('GET', '/api/auth/me')).status, 401);
    assert.equal((await s.call('GET', '/api/auth/me', { token: t + 'x' })).status, 401);
    // тот же installId -> тот же пользователь
    const a = await s.call('POST', '/api/auth/anonymous', { body: { installId: 'install_0001_' + 'a'.repeat(16) } });
    assert.equal(a.body.userId, me.body.userId);
  } finally { await s.close(); }
});

test('gating: без подписки 402 на индикаторы и AI; статус free', async () => {
  const s = await start();
  try {
    const t = await s.newUser();
    const st = await s.call('GET', '/api/subscription/status', { token: t });
    assert.equal(st.body.entitlements.premium, false);
    assert.equal(st.body.entitlements.devModeAvailable, false);

    const ind = await s.call('POST', '/api/indicators/compute', { token: t, body: { indicators: ['nw'], candles: candles() } });
    assert.equal(ind.status, 402);
    assert.equal(ind.body.error, 'subscription_required');

    const ai = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }] } });
    assert.equal(ai.status, 402);
  } finally { await s.close(); }
});

test('подписка (mock): verify -> premium, индикаторы считаются; expired -> снова 402', async () => {
  const s = await start();
  try {
    const t = await s.newUser();
    const bad = await s.call('POST', '/api/subscription/verify', { token: t, body: { productId: 'meridian_premium', purchaseToken: 'mock_invalid_abcdefgh' } });
    assert.equal(bad.status, 400);

    const ok = await s.call('POST', '/api/subscription/verify', { token: t, body: { productId: 'meridian_premium', purchaseToken: 'mock_active_abcdefgh' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.entitlements.premium, true);
    assert.equal(ok.body.entitlements.source, 'subscription');

    const r = await s.call('POST', '/api/indicators/compute', {
      token: t,
      body: { indicators: ['nw', 'ma', 'pro', 'alpha'], candles: candles(), params: { nw: { bandwidth: 8, mult: 3 }, ma: { mode: 'or' } } },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body.result).sort(), ['alpha', 'ma', 'nw', 'pro']);
    assert.equal(r.body.candles, 200);

    // другой пользователь с истёкшей подпиской — нет доступа
    const t2 = await s.newUser();
    await s.call('POST', '/api/subscription/verify', { token: t2, body: { productId: 'meridian_premium', purchaseToken: 'mock_expired_abcdefgh' } });
    const st = await s.call('GET', '/api/subscription/status', { token: t2 });
    assert.equal(st.body.entitlements.premium, false);
  } finally { await s.close(); }
});

test('индикаторы: валидация входа', async () => {
  const s = await start();
  try {
    const t = await s.newUser();
    await s.call('POST', '/api/subscription/verify', { token: t, body: { productId: 'meridian_premium', purchaseToken: 'mock_active_abcdefgh' } });
    const c = candles();
    assert.equal((await s.call('POST', '/api/indicators/compute', { token: t, body: { indicators: ['zzz'], candles: c } })).status, 400);
    assert.equal((await s.call('POST', '/api/indicators/compute', { token: t, body: { indicators: ['nw'], candles: 'x' } })).status, 400);
    assert.equal((await s.call('POST', '/api/indicators/compute', { token: t, body: { indicators: ['nw'], candles: [{ open: 'a' }, { open: 1 }] } })).status, 400);
    const al = await s.call('GET', '/api/indicators/allowed', { token: t });
    assert.equal(al.body.premium, true);
    assert.ok(al.body.indicators.every((i) => i.allowed));
  } finally { await s.close(); }
});

test('dev: в test с флагом включает все функции; без флага 403; /status', async () => {
  const on = await start({ DEV_MODE_ENABLED: 'true' });
  try {
    const t = await on.newUser();
    assert.equal((await on.call('GET', '/api/dev/status')).body.available, true);
    const r = await on.call('POST', '/api/dev/enable-all-features', { token: t });
    assert.equal(r.status, 200);
    assert.equal(r.body.entitlements.premium, true);
    assert.equal(r.body.entitlements.source, 'dev');
    const off = await on.call('POST', '/api/dev/disable-all-features', { token: t });
    assert.equal(off.body.entitlements.premium, false);
  } finally { await on.close(); }

  const off = await start({ DEV_MODE_ENABLED: 'false' });
  try {
    const t = await off.newUser();
    assert.equal((await off.call('GET', '/api/dev/status')).body.available, false);
    assert.equal((await off.call('POST', '/api/dev/enable-all-features', { token: t })).status, 403);
  } finally { await off.close(); }
});

test('dev: x-dev-key требуется, если задан DEV_ACCESS_KEY', async () => {
  const s = await start({ DEV_MODE_ENABLED: 'true', DEV_ACCESS_KEY: 'secret-key' });
  try {
    const t = await s.newUser();
    assert.equal((await s.call('POST', '/api/dev/enable-all-features', { token: t })).status, 403);
    assert.equal((await s.call('POST', '/api/dev/enable-all-features', { token: t, headers: { 'x-dev-key': 'nope' } })).status, 403);
    assert.equal((await s.call('POST', '/api/dev/enable-all-features', { token: t, headers: { 'x-dev-key': 'secret-key' } })).status, 200);
  } finally { await s.close(); }
});

test('dev-грант в БД игнорируется в production (defense in depth) и токен другой среды отклоняется', async () => {
  // 1) staging выдаёт грант в общий store
  const staging = await start({ APP_ENV: 'staging', DEV_MODE_ENABLED: 'true' });
  const tStaging = await staging.newUser();
  await staging.call('POST', '/api/dev/enable-all-features', { token: tStaging });
  const userId = (await staging.call('GET', '/api/auth/me', { token: tStaging })).body.userId;
  const store = staging.ctx.store;
  await staging.close();

  // 2) production с тем же store: грант не действует
  const prod = await start(
    { APP_ENV: 'production', PLAY_VALIDATION_MODE: 'google', DEV_MODE_ENABLED: 'false' },
    { store, play: { mode: 'google', async getSubscription() { throw new Error('not used'); }, async acknowledge() { return true; } } },
  );
  try {
    // токен staging не принимается в production
    assert.equal((await prod.call('GET', '/api/auth/me', { token: tStaging })).status, 401);
    // даже валидный prod-токен того же пользователя не получает premium из dev-гранта
    const { issueUserToken } = require('../../auth/tokens');
    const { token } = issueUserToken(userId, prod.config);
    const st = await prod.call('GET', '/api/subscription/status', { token });
    assert.equal(st.status, 200);
    assert.equal(st.body.entitlements.premium, false);
    assert.equal((await prod.call('POST', '/api/dev/enable-all-features', { token })).status, 403);
  } finally { await prod.close(); }
});

test('AI: статистический прогноз без LLM; кэш свечей; 400 на плохие входы', async () => {
  const http = fakeHttp();
  const s = await start({ DEV_MODE_ENABLED: 'true' }, { http });
  try {
    const t = await s.newUser();
    await s.call('POST', '/api/dev/enable-all-features', { token: t });
    assert.equal((await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [] } })).status, 400);
    assert.equal((await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'bad symbol!' }] } })).status, 400);

    const r = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'btc' }, { symbol: 'ETH' }], lang: 'ru' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
    assert.equal(r.body.model.narrative, 'template');
    assert.equal(r.body.items.length, 2);
    assert.equal(r.body.items[0].forecasts.length, 2);
    assert.ok(r.body.items[0].summary.length > 0);
    assert.ok(r.body.disclaimer);
    const before = http.calls.market;
    await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }], lang: 'ru' } });
    assert.equal(http.calls.market, before, 'свечи должны браться из кэша');
  } finally { await s.close(); }
});

test('AI: market data недоступны -> fallback на цены клиента, затем unavailable', async () => {
  const http = fakeHttp({ failMarket: true });
  const s = await start({ DEV_MODE_ENABLED: 'true' }, { http });
  try {
    const t = await s.newUser();
    await s.call('POST', '/api/dev/enable-all-features', { token: t });
    const prices = makeKlines(168).map((k) => +k[4]);
    const r = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC', prices }] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.items[0].status, 'degraded');
    assert.equal(r.body.items[0].dataSource, 'client');

    const u = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'ETH' }] } });
    assert.equal(u.status, 200);
    assert.equal(u.body.status, 'unavailable');
  } finally { await s.close(); }
});

test('AI: LLM включён -> текст от LLM; LLM упал -> шаблон + warning', async () => {
  const llmOk = { overall: 'LLM overall', coins: { BTC: 'LLM btc text' } };
  const envLlm = { DEV_MODE_ENABLED: 'true', AI_LLM_ENABLED: 'true', AI_LLM_API_KEY: 'k' };

  const s1 = await start(envLlm, { http: fakeHttp({ llm: llmOk }) });
  try {
    const t = await s1.newUser();
    await s1.call('POST', '/api/dev/enable-all-features', { token: t });
    const r = await s1.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }] } });
    assert.equal(r.body.overall, 'LLM overall');
    assert.equal(r.body.items[0].summary, 'LLM btc text');
    assert.match(r.body.model.narrative, /^llm:/);
  } finally { await s1.close(); }

  const s2 = await start(envLlm, { http: fakeHttp({ llm: null }) });
  try {
    const t = await s2.newUser();
    await s2.call('POST', '/api/dev/enable-all-features', { token: t });
    const r = await s2.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.model.narrative, 'template');
    assert.ok(r.body.warnings.includes('llm_unavailable_template_used'));
  } finally { await s2.close(); }
});

test('RTDN: без/с неверным секретом 403; с верным 204', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/api/subscription/rtdn', { body: {} })).status, 403);
    assert.equal((await s.call('POST', '/api/subscription/rtdn?secret=bad', { body: {} })).status, 403);
    assert.equal((await s.call('POST', '/api/subscription/rtdn?secret=rtdn-secret', { body: {} })).status, 204);
  } finally { await s.close(); }
});

test('404 и health', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('GET', '/api/premium/health')).body.ok, true);
    assert.equal((await s.call('GET', '/api/nope')).status, 404);
  } finally { await s.close(); }
});

test('access code: корректный код даёт Premium (в production тоже), неверный 400, регистр/дефисы не важны', async () => {
  const s = await start({ PREMIUM_ACCESS_CODES: 'REVIEW-AB12-CD34-EF56:14' });
  try {
    const t = await s.newUser();
    assert.equal((await s.call('POST', '/api/subscription/redeem-code', { body: { code: 'REVIEW-AB12-CD34-EF56' } })).status, 401);
    const bad = await s.call('POST', '/api/subscription/redeem-code', { token: t, body: { code: 'WRONG-CODE-0000-0000' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_access_code');
    assert.equal((await s.call('POST', '/api/subscription/redeem-code', { token: t, body: {} })).status, 400);
    assert.equal((await s.call('GET', '/api/subscription/status', { token: t })).body.entitlements.premium, false);

    const ok = await s.call('POST', '/api/subscription/redeem-code', { token: t, body: { code: ' review ab12 cd34 ef56 ' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.entitlements.premium, true);
    assert.equal(ok.body.entitlements.source, 'code');
    assert.ok(Date.parse(ok.body.entitlements.accessCode.expiresAt) > Date.now() + 13 * 86400000);

    // серверный gating пропускает
    const st = await s.call('GET', '/api/subscription/status', { token: t });
    assert.equal(st.body.entitlements.features.aiAnalysis, true);
    assert.ok(st.body.entitlements.features.indicators.length > 0);
  } finally { await s.close(); }
});

test('access code: срок истекает, удаление кода из конфига отзывает доступ, production разрешён', async () => {
  let clock = Date.now();
  const s = await start({ PREMIUM_ACCESS_CODES: 'ABCD1234EFGH:1' }, { now: () => clock });
  try {
    const t = await s.newUser();
    assert.equal((await s.call('POST', '/api/subscription/redeem-code', { token: t, body: { code: 'abcd-1234-efgh' } })).body.entitlements.premium, true);
    clock += 2 * 86400000; // через 2 дня при сроке 1 день
    assert.equal((await s.call('GET', '/api/subscription/status', { token: t })).body.entitlements.premium, false);
  } finally { await s.close(); }

  const a = await start({ PREMIUM_ACCESS_CODES: 'ABCD1234EFGH:7' });
  const ta = await a.newUser();
  await a.call('POST', '/api/subscription/redeem-code', { token: ta, body: { code: 'ABCD1234EFGH' } });
  const store = a.ctx.store;
  await a.close();
  // тот же store, но код убран из конфигурации => доступ отозван
  const b = await start({ PREMIUM_ACCESS_CODES: '' }, { store });
  try {
    const st = await b.call('GET', '/api/subscription/status', { token: ta });
    assert.equal(st.status, 200);
    assert.equal(st.body.entitlements.premium, false);
  } finally { await b.close(); }
});

test('access code: перебор ограничивается (429), конфиг валидируется', async () => {
  const s = await start({ PREMIUM_ACCESS_CODES: 'ABCD1234EFGH' });
  try {
    const t = await s.newUser();
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await s.call('POST', '/api/subscription/redeem-code', { token: t, body: { code: `nope-${i}-xxxxxxxx` } })).status;
    }
    assert.equal(last, 429);
  } finally { await s.close(); }

  const { loadConfig } = require('../config');
  const { makeEnv } = require('./helpers');
  assert.throws(() => loadConfig(makeEnv({ PREMIUM_ACCESS_CODES: 'short' })), /короткий/);
  assert.throws(() => loadConfig(makeEnv({ PREMIUM_ACCESS_CODES: 'ABCD1234EFGH:0' })), /срок/);
  assert.equal(loadConfig(makeEnv({ PREMIUM_ACCESS_CODES: 'ABCD1234EFGH, ABCD-1234-EFGH' })).accessCodes.length, 1); // дубликаты схлопываются
  assert.equal(loadConfig(makeEnv()).accessCodes.length, 0);
  // production + код: разрешено
  const prod = loadConfig({ APP_ENV: 'production', AUTH_JWT_SECRET: 'y'.repeat(40), PREMIUM_ACCESS_CODES: 'ABCD1234EFGH:14' });
  assert.equal(prod.accessCodes[0].days, 14);
});
