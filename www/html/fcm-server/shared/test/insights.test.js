'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { coinStats, statsFromPrices, pearson, buildPortfolio, logReturns } = require('../../ai-analytics/insights');
const { templateSummary, coinReasons, portfolioInsights, portfolioOverall } = require('../../ai-analytics/narrative');
const { start, makeKlines, fakeHttp } = require('./helpers');

const candlesFrom = (n, f, step = 3600000) =>
  Array.from({ length: n }, (_, i) => ({ time: i * step, close: f(i), high: f(i) * 1.01, low: f(i) * 0.99, volume: 100 }));

const fc = (over = {}) => ({
  horizon: '24h', steps: 24, direction: 'up', probUp: 0.6, volatilityPct: 4,
  confidence: 'medium', signals: { trend: 0.5, momentum: 0.2, rsi14: 55 }, rangePct: { low: -3, high: 4 }, ...over,
});
const item = (symbol, f = {}, extra = {}) => ({ symbol, status: 'ok', forecasts: [fc(f)], stats: null, ...extra });

test('coinStats: изменения за 24ч/7д/30д, просадка от максимума, всплеск объёма', () => {
  const c1 = candlesFrom(300, (i) => 100 + i * 0.1);
  c1[c1.length - 1].volume = 100; for (let i = 276; i < 300; i++) c1[i].volume = 400;
  const c4 = candlesFrom(300, (i) => 100 + i * 0.5, 4 * 3600000);
  const s = coinStats({ '1h': c1, '4h': c4 });
  assert.ok(s.change24h > 0 && s.change7d > 0 && s.change30d > 0);
  assert.equal(s.drawdown.pct, 0);
  assert.equal(s.drawdown.days, 50);
  assert.ok(s.volumeRatio > 3);
  // клиентский fallback
  const p = statsFromPrices(Array.from({ length: 168 }, (_, i) => 100 + i));
  assert.ok(p.change24h > 0);
  assert.equal(p.change7d, null);
});

test('pearson: идентичные ряды = 1, противоположные = -1, мало данных = null', () => {
  const a = Array.from({ length: 100 }, (_, i) => Math.sin(i));
  assert.ok(Math.abs(pearson(a, a) - 1) < 1e-9);
  assert.ok(Math.abs(pearson(a, a.map((x) => -x)) + 1) < 1e-9);
  assert.equal(pearson(a.slice(0, 10), a.slice(0, 10)), null);
  assert.equal(logReturns([1, 2, 4]).length, 2);
});

test('buildPortfolio: рейтинг, концентрация, корреляция, риск', () => {
  const items = [
    item('AAA', { probUp: 0.7, volatilityPct: 2 }),
    item('BBB', { probUp: 0.3, volatilityPct: 10 }),
    item('CCC', { probUp: 0.5, volatilityPct: 3 }),
  ];
  const base = Array.from({ length: 100 }, (_, i) => Math.sin(i / 3) / 100);
  const returns = { AAA: base, BBB: base.map((x) => x * 2), CCC: Array.from({ length: 100 }, (_, i) => Math.cos(i * 1.7) / 100) };
  const p = buildPortfolio({ items, returns, values: { AAA: 900, BBB: 50, CCC: 50 } });
  assert.equal(p.strongest.symbol, 'AAA');
  assert.equal(p.weakest.symbol, 'BBB');
  assert.equal(p.mostVolatile.symbol, 'BBB');
  assert.equal(p.concentration.symbol, 'AAA');
  assert.equal(p.concentration.level, 'high');
  assert.equal(items[0].weightPct, 90);
  assert.equal(p.correlation.pairs[0].corr, 1);
  assert.equal(p.riskLevel, 'low'); // взвешено по стоимости: почти всё в AAA
  // без стоимостей: поровну, доли не выдумываются
  const eq = buildPortfolio({ items: items.map((i) => ({ ...i })), returns });
  assert.equal(eq.concentration, null);
  assert.equal(eq.weighted, false);
  assert.equal(buildPortfolio({ items: [{ symbol: 'X', forecasts: [] }] }), null);
});

test('buildPortfolio: нет явного перевеса -> нет strongest/weakest', () => {
  const p = buildPortfolio({ items: [item('A', { probUp: 0.51 }), item('B', { probUp: 0.49 })] });
  assert.equal(p.strongest, null);
  assert.equal(p.weakest, null);
  assert.ok(portfolioInsights(p, 'en').some((i) => i.code === 'no_edge'));
});

test('narrative: причины и вывод на en/ru, без NaN/undefined', () => {
  const it = item('AAA', { signals: { trend: 0.6, momentum: 0.1, rsi14: 76 } }, {
    stats: { change7d: 8.4, change30d: -25, drawdown: { pct: -30, days: 50 }, volumeRatio: 2.4 },
  });
  const other = { ...fc({ horizon: '7d', direction: 'down', probUp: 0.4 }) };
  it.forecasts.push(other);
  for (const L of ['en', 'ru']) {
    const codes = coinReasons(it, L).map((r) => r.code);
    assert.ok(codes.includes('trend_up') && codes.includes('rsi_overbought') && codes.includes('volatility'));
    assert.ok(coinReasons(it, L).length <= 5);
    const text = [templateSummary(it, L), ...coinReasons(it, L).map((r) => r.text)].join(' ');
    assert.doesNotMatch(text, /NaN|undefined|null/);
  }
  assert.match(templateSummary(it, 'en'), /7d outlook points the other way/);
  assert.match(templateSummary(it, 'ru'), /Но на 7d/);
  assert.match(portfolioOverall([it], buildPortfolio({ items: [it] }), 'ru'), /Уровень риска/);
});

test('API: value -> доли портфеля, portfolio.insights, reasons, stats', async () => {
  const s = await start({ DEV_MODE_ENABLED: 'true' }, { http: fakeHttp() });
  try {
    const t = await s.newUser();
    await s.call('POST', '/api/dev/enable-all-features', { token: t });
    const r = await s.call('POST', '/api/portfolio/ai-analysis', {
      token: t,
      body: { coins: [{ symbol: 'BTC', value: 900 }, { symbol: 'ETH', value: 100 }, { symbol: 'SOL', value: -5 }], lang: 'en' },
    });
    assert.equal(r.status, 200);
    const { items, portfolio } = r.body;
    assert.equal(items[0].weightPct, 90);
    assert.equal(items[2].weightPct, 0); // отрицательное значение отброшено
    assert.ok(items[0].stats && 'change7d' in items[0].stats);
    assert.ok(items[0].reasons.length > 0 && items[0].reasons.every((x) => x.text && x.tone));
    assert.ok(Array.isArray(portfolio.insights));
    assert.equal(portfolio.concentration.symbol, 'BTC');
    assert.ok(portfolio.riskLevel);
    assert.match(r.body.overall, /Portfolio risk level/);
    // без value: доли не выдумываются
    const r2 = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }, { symbol: 'ETH' }] } });
    assert.equal(r2.body.items[0].weightPct, null);
    assert.equal(r2.body.portfolio.concentration, null);
  } finally { await s.close(); }
});

test('forecast: веер (fan) и history в ответе, квантили упорядочены', async () => {
  const s = await start({ DEV_MODE_ENABLED: 'true' }, { http: fakeHttp() });
  try {
    const t = await s.newUser();
    await s.call('POST', '/api/dev/enable-all-features', { token: t });
    const r = await s.call('POST', '/api/portfolio/ai-analysis', { token: t, body: { coins: [{ symbol: 'BTC' }, { symbol: 'ETH' }] } });
    const it = r.body.items[0];
    for (const f of it.forecasts) {
      assert.ok(f.history.length >= 48);
      assert.equal(f.fan[0].t, 0);
      assert.equal(f.fan[f.fan.length - 1].t, 1);
      for (const p of f.fan) assert.ok(p.low <= p.q1 && p.q1 <= p.median && p.median <= p.q3 && p.q3 <= p.high);
      // конец веера совпадает с итоговыми квантилями
      assert.ok(Math.abs(f.fan[f.fan.length - 1].median - f.price.median) / f.price.median < 1e-4);
      // веер расширяется со временем
      const w = (p) => p.high - p.low;
      assert.ok(w(f.fan[f.fan.length - 1]) > w(f.fan[1]));
    }
    const pf = r.body.portfolio;
    assert.ok(pf.avgProbUp > 0 && pf.avgProbUp < 1);
    assert.equal(pf.counts.up + pf.counts.down + pf.counts.sideways, 2);
  } finally { await s.close(); }
});
