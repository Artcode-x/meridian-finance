'use strict';
const { fetchCandles } = require('./marketData');
const { forecastHorizon, MIN_POINTS } = require('./forecast');
const { templateSummary, templateOverall, coinReasons, portfolioInsights, portfolioOverall, llmNarrative } = require('./narrative');
const { coinStats, statsFromPrices, logReturns, buildPortfolio } = require('./insights');

const MODEL_ID = 'stat-mc-v1';
const RETURNS_TAIL = 168; // часовых доходностей для корреляций
const DISCLAIMER = {
  en: 'Approximate statistical estimate, not financial advice. Crypto markets are highly volatile.',
  ru: 'Приблизительная статистическая оценка, не финансовая рекомендация. Рынок криптовалют крайне волатилен.',
};

// Горизонт -> какие свечи и сколько шагов
const HORIZONS = {
  '24h': { interval: '1h', steps: 24, limit: 300 },
  '7d': { interval: '4h', steps: 42, limit: 300 },
};
const DEFAULT_HORIZONS = ['24h', '7d'];
const HISTORY_POINTS = { '24h': 48, '7d': 56 }; // сколько последних свечей отдать для графика
const sig = (x) => Number(x.toPrecision(6));

function createAiService({ config, logger, http, now = () => Date.now() }) {
  const ai = config.ai;
  const ttl = ai.cacheTtlSeconds * 1000;
  const candleCache = new Map(); // key -> { at, value }
  const narrativeCache = new Map();

  const cacheGet = (m, key) => {
    const e = m.get(key);
    return e && now() - e.at < ttl ? e.value : null;
  };
  const cacheSet = (m, key, value) => {
    m.set(key, { at: now(), value });
    if (m.size > 500) m.delete(m.keys().next().value); // простая защита от роста
    return value;
  };

  async function getCandles(symbol, interval, limit) {
    const key = `${symbol}|${interval}`;
    const hit = cacheGet(candleCache, key);
    if (hit) return hit;
    const candles = await fetchCandles({ baseUrls: ai.marketDataUrls, symbol, interval, limit, http });
    return cacheSet(candleCache, key, candles);
  }

  /** Прогноз по одной монете. Никогда не бросает: возвращает status ok | degraded | no_data. */
  async function analyzeCoin(coin, horizons, returns) {
    const item = {
      id: coin.id || coin.symbol.toLowerCase(),
      symbol: coin.symbol,
      status: 'no_data',
      dataSource: null,
      price: null,
      forecasts: [],
      stats: null,
      reasons: [],
      weightPct: null,
      summary: '',
    };
    const byInterval = {};

    for (const h of horizons) {
      const spec = HORIZONS[h];
      try {
        const candles = await getCandles(coin.symbol, spec.interval, spec.limit);
        byInterval[spec.interval] = candles;
        const closes = candles.map((c) => c.close);
        const lastTime = candles[candles.length - 1].time;
        const f = forecastHorizon(closes, { steps: spec.steps, seedKey: `${coin.symbol}|${h}|${lastTime}` });
        if (f) {
          item.forecasts.push({ horizon: h, interval: spec.interval, ...f, history: closes.slice(-HISTORY_POINTS[h]).map(sig) });
          item.dataSource = 'binance';
          item.price = closes[closes.length - 1];
          item.status = 'ok';
        }
      } catch (e) {
        logger.warn(`market data ${coin.symbol} ${spec.interval}:`, e.code || e.message);
      }
    }

    // Fallback: ряд цен, присланный клиентом (например sparkline_in_7d ~ часовые точки) — только горизонт 24h
    if (!item.forecasts.length && Array.isArray(coin.prices) && coin.prices.length >= MIN_POINTS) {
      const closes = coin.prices.map(Number).filter((x) => Number.isFinite(x) && x > 0);
      const f = forecastHorizon(closes, { steps: HORIZONS['24h'].steps, seedKey: `${coin.symbol}|24h|client|${closes.length}` });
      if (f) {
        item.forecasts.push({ horizon: '24h', interval: '1h', ...f, confidence: 'low', history: closes.slice(-HISTORY_POINTS['24h']).map(sig) });
        item.dataSource = 'client';
        item.price = closes[closes.length - 1];
        item.status = 'degraded';
        item.stats = statsFromPrices(closes);
        returns.set(coin.symbol, logReturns(closes).slice(-RETURNS_TAIL));
      }
    }
    if (item.dataSource === 'binance') {
      item.stats = coinStats(byInterval);
      const c1 = byInterval['1h'];
      if (c1) returns.set(coin.symbol, logReturns(c1.map((c) => c.close)).slice(-RETURNS_TAIL));
    }
    return item;
  }

  async function mapLimit(arr, limit, fn) {
    const out = new Array(arr.length);
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(limit, arr.length) }, async () => {
        while (i < arr.length) {
          const idx = i++;
          out[idx] = await fn(arr[idx]);
        }
      }),
    );
    return out;
  }

  /**
   * @param {{coins: {id?:string, symbol:string, prices?:number[], value?:number}[], horizons?: string[], lang?: 'en'|'ru'}} p
   */
  async function analyze({ coins, horizons, lang = 'en' }) {
    const L = lang === 'ru' ? 'ru' : 'en';
    const hs = (horizons && horizons.length ? horizons : DEFAULT_HORIZONS).filter((h) => HORIZONS[h]);
    const warnings = [];

    const returns = new Map(); // symbol -> часовые лог-доходности (для корреляций)
    const items = await mapLimit(coins, 3, (c) => analyzeCoin(c, hs, returns));
    const usable = items.filter((i) => i.forecasts.length);

    if (!usable.length) {
      return {
        status: 'unavailable',
        generatedAt: new Date(now()).toISOString(),
        model: { forecast: MODEL_ID, narrative: null },
        items,
        overall: templateOverall(items, L),
        warnings: ['market_data_unavailable'],
        disclaimer: DISCLAIMER[L],
      };
    }
    if (items.some((i) => i.status === 'degraded')) warnings.push('limited_data_for_some_coins');
    if (items.some((i) => i.status === 'no_data')) warnings.push('no_data_for_some_coins');

    // Пояснения: LLM (если включён) -> шаблон
    let narrativeSource = 'template';
    const values = {};
    for (const c of coins) if (c.value > 0) values[c.symbol] = c.value;
    const portfolio = buildPortfolio({ items, returns: Object.fromEntries(returns), values });
    let overall = portfolioOverall(items, portfolio, L);
    for (const it of items) {
      it.summary = it.forecasts.length ? templateSummary(it, L) : '';
      it.reasons = coinReasons(it, L);
    }
    const insights = portfolioInsights(portfolio, L);

    if (ai.llmEnabled && ai.llmApiKey) {
      const nKey = `${L}|${usable.map((i) => `${i.symbol}:${i.forecasts.map((f) => `${f.horizon}${f.direction}${f.probUp}`).join('')}`).join(',')}`;
      let nar = cacheGet(narrativeCache, nKey);
      try {
        if (!nar) nar = cacheSet(narrativeCache, nKey, await llmNarrative({ ai, items, lang: L, http }));
        for (const it of items) if (nar.coins[it.symbol]) it.summary = nar.coins[it.symbol];
        if (nar.overall) overall = nar.overall;
        narrativeSource = `llm:${ai.llmModel}`;
      } catch (e) {
        logger.warn('LLM narrative failed, using template:', e.message);
        warnings.push('llm_unavailable_template_used');
      }
    }

    return {
      status: warnings.length ? 'partial' : 'ok',
      generatedAt: new Date(now()).toISOString(),
      model: { forecast: MODEL_ID, narrative: narrativeSource },
      items,
      overall,
      portfolio: portfolio && { ...portfolio, insights },
      warnings,
      disclaimer: DISCLAIMER[L],
    };
  }

  return { analyze, HORIZONS };
}

module.exports = { createAiService, HORIZONS, DEFAULT_HORIZONS, MODEL_ID };
