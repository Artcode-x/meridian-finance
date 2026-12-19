'use strict';
/** Текстовые пояснения: шаблонные (всегда доступны) и через LLM (опционально). */
const axios = require('axios');

const Lang = (lang) => (lang === 'ru' ? 'ru' : 'en');
/** Число с нужным разделителем: 1.5 (en) / 1,5 (ru). */
const num = (n, L, d = 1) => (L === 'ru' ? Number(n).toFixed(d).replace('.', ',') : Number(n).toFixed(d));
const signedPct = (n, L, d = 1) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${num(Math.abs(n), L, d)}%`;

const volClass = (dailyVol) => (dailyVol >= 5 ? 'high' : dailyVol >= 2.5 ? 'moderate' : 'low');
const VOL_WORD = {
  en: { low: 'low', moderate: 'moderate', high: 'high' },
  ru: { low: 'низкая', moderate: 'умеренная', high: 'высокая' },
};
const STRENGTH = {
  en: { slight: 'Slight', moderate: 'Moderate', strong: 'Strong' },
  ru: { slight: 'Лёгкий', moderate: 'Умеренный', strong: 'Выраженный' },
};
const HORIZON_WORD = {
  en: { '24h': 'the next 24h', '7d': 'the next 7 days' },
  ru: { '24h': 'ближайшие 24 ч', '7d': 'ближайшие 7 дней' },
};

const dailyVolOf = (f) => {
  if (!f || !Number.isFinite(f.volatilityPct)) return null;
  return f.volatilityPct / Math.sqrt((f.horizon === '7d' ? 168 : 24) / 24);
};

/**
 * Краткий вывод по монете: сила уклона + волатильность (+ контраст горизонтов).
 * Цифры вероятностей/диапазонов здесь не повторяются: клиент показывает их отдельно.
 */
function templateSummary(item, lang = 'en') {
  const L = Lang(lang);
  const fs = item.forecasts || [];
  if (!fs.length) return '';
  const main = fs[0];
  const edge = Math.abs(main.probUp - 0.5);
  const strength = edge < 0.08 ? 'slight' : edge < 0.15 ? 'moderate' : 'strong';
  const dv = dailyVolOf(main);
  const vc = dv === null ? null : volClass(dv);
  const hz = HORIZON_WORD[L][main.horizon] || main.horizon;

  let head;
  if (main.direction === 'sideways') {
    head = L === 'ru' ? `Явного направления на ${hz} нет` : `No clear direction for ${hz}`;
  } else if (L === 'ru') {
    head = `${STRENGTH.ru[strength]} уклон ${main.direction === 'up' ? 'вверх' : 'вниз'} на ${hz}`;
  } else {
    head = `${STRENGTH.en[strength]} ${main.direction === 'up' ? 'upward' : 'downward'} bias for ${hz}`;
  }
  if (vc) head += L === 'ru' ? `, ${VOL_WORD.ru[vc]} волатильность.` : `, ${VOL_WORD.en[vc]} volatility.`;
  else head += '.';

  // Горизонты расходятся: стоит сказать об этом прямо
  const other = fs.find((f) => f !== main && f.direction !== 'sideways' && main.direction !== 'sideways' && f.direction !== main.direction);
  if (other) {
    head += L === 'ru'
      ? ` Но на ${other.horizon} картина обратная: уклон ${other.direction === 'up' ? 'вверх' : 'вниз'}.`
      : ` But the ${other.horizon} outlook points the other way (${other.direction === 'up' ? 'upward' : 'downward'}).`;
  }
  return head;
}

/**
 * Причины простым языком: из сигналов и статистики, которые уже посчитаны сервером.
 * Возвращает [{ code, tone, text }], tone: up | down | warning | neutral.
 */
function coinReasons(item, lang = 'en') {
  const L = Lang(lang);
  const fs = item.forecasts || [];
  if (!fs.length) return [];
  const main = fs[0];
  const sg = main.signals || {};
  const st = item.stats || {};
  const out = [];
  const add = (code, tone, en, ru) => out.push({ code, tone, text: L === 'ru' ? ru : en });

  if (Number.isFinite(sg.trend)) {
    if (sg.trend >= 0.25) add('trend_up', 'up', 'Short-term average is above the long-term one: the trend is up.', 'Краткосрочная средняя выше долгосрочной: тренд восходящий.');
    else if (sg.trend <= -0.25) add('trend_down', 'down', 'Short-term average is below the long-term one: the trend is down.', 'Краткосрочная средняя ниже долгосрочной: тренд нисходящий.');
    else add('trend_flat', 'neutral', 'No clear trend: short and long averages are close.', 'Явного тренда нет: краткосрочная и долгосрочная средние близки.');
  }
  if (Number.isFinite(sg.rsi14)) {
    const r = num(sg.rsi14, L, 0);
    if (sg.rsi14 >= 70) add('rsi_overbought', 'warning', `RSI is ${r}: the coin looks overbought, a pullback is more likely than usual.`, `RSI ${r}: монета выглядит перекупленной, откат вероятнее обычного.`);
    else if (sg.rsi14 <= 30) add('rsi_oversold', 'up', `RSI is ${r}: the coin looks oversold, a rebound is possible.`, `RSI ${r}: монета выглядит перепроданной, возможен отскок.`);
  }
  if (Number.isFinite(st.change7d) && Math.abs(st.change7d) >= 1) {
    const v = signedPct(st.change7d, L);
    add('change7d', st.change7d > 0 ? 'up' : 'down', `${st.change7d > 0 ? 'Up' : 'Down'} ${num(Math.abs(st.change7d), L)}% over the last 7 days.`, `За 7 дней: ${v}.`);
  }
  if (Number.isFinite(st.change30d) && Math.abs(st.change30d) >= 10) {
    const v = signedPct(st.change30d, L);
    add('change30d', st.change30d > 0 ? 'up' : 'down', `${st.change30d > 0 ? 'Up' : 'Down'} ${num(Math.abs(st.change30d), L)}% over the last 30 days.`, `За 30 дней: ${v}.`);
  }
  if (st.drawdown && Number.isFinite(st.drawdown.pct)) {
    const { pct, days } = st.drawdown;
    if (pct <= -20) add('far_from_high', 'warning', `Trading ${num(Math.abs(pct), L, 0)}% below its ${days}-day high.`, `Цена на ${num(Math.abs(pct), L, 0)}% ниже максимума за ${days} дн.`);
    else if (pct >= -3) add('near_high', 'up', `Trading near its ${days}-day high.`, `Цена вблизи максимума за ${days} дн.`);
  }
  if (Number.isFinite(st.volumeRatio)) {
    if (st.volumeRatio >= 1.8) add('volume_spike', 'warning', `Trading volume is ${num(st.volumeRatio, L)}× the recent daily average: unusual activity.`, `Объём торгов в ${num(st.volumeRatio, L)} раза выше среднего за сутки: необычная активность.`);
    else if (st.volumeRatio <= 0.5) add('volume_low', 'neutral', 'Trading volume is unusually low, so moves are less reliable.', 'Объём торгов необычно низкий, движения менее надёжны.');
  }

  const dv = dailyVolOf(main);
  const reasons = out.slice(0, 4);
  if (dv !== null) {
    const vc = volClass(dv);
    const range = num(dv, L);
    add('volatility', vc === 'high' ? 'warning' : 'neutral',
      `Typical daily swing is about ±${range}% (${VOL_WORD.en[vc]} volatility).`,
      `Типичный дневной размах около ±${range}% (${VOL_WORD.ru[vc]} волатильность).`);
    reasons.push(out[out.length - 1]);
  }
  return reasons;
}

/** Сводка по портфелю: булеты (код, тон, текст). */
function portfolioInsights(p, lang = 'en') {
  const L = Lang(lang);
  if (!p) return [];
  const out = [];
  const add = (code, tone, en, ru, symbols) => out.push({ code, tone, text: L === 'ru' ? ru : en, symbols });
  const pu = (x) => num(x * 100, L, 0);

  if (p.strongest) add('strongest', 'up', `Strongest outlook: ${p.strongest.symbol} (${pu(p.strongest.probUp)}% average chance of growth).`, `Наиболее сильный прогноз: ${p.strongest.symbol} (средняя вероятность роста ${pu(p.strongest.probUp)}%).`, [p.strongest.symbol]);
  if (p.weakest) add('weakest', 'down', `Weakest outlook: ${p.weakest.symbol} (${pu(p.weakest.probUp)}% average chance of growth).`, `Наиболее слабый прогноз: ${p.weakest.symbol} (средняя вероятность роста ${pu(p.weakest.probUp)}%).`, [p.weakest.symbol]);
  if (!p.strongest && !p.weakest && p.coins > 1) {
    add('no_edge', 'neutral', 'No coin shows a clear edge right now. That is typical for calm markets: the risk picture below matters more than direction.', 'Сейчас ни у одной монеты нет явного перевеса. Это типично для спокойного рынка: картина рисков важнее направления.');
  }

  if (p.concentration && p.concentration.level !== 'low') {
    const c = p.concentration;
    add('concentration', c.level === 'high' ? 'warning' : 'neutral',
      `${c.symbol} is ${num(c.sharePct, L, 0)}% of your portfolio: its moves will dominate the result.`,
      `${c.symbol} занимает ${num(c.sharePct, L, 0)}% портфеля: его движения определят результат.`, [c.symbol]);
  }

  if (p.correlation) {
    const c = p.correlation;
    if (c.level === 'high' || c.pairs.length) {
      const pair = c.pairs[0];
      const who = pair ? `${pair.a} / ${pair.b} (${num(pair.corr, L, 2)})` : '';
      add('correlation_high', 'warning',
        `Your coins move largely together (average correlation ${num(c.avg, L, 2)}${who ? `; closest pair ${who}` : ''}), so diversification is limited.`,
        `Ваши монеты двигаются в основном синхронно (средняя корреляция ${num(c.avg, L, 2)}${who ? `; ближайшая пара ${who}` : ''}), поэтому диверсификация ограничена.`,
        pair ? [pair.a, pair.b] : undefined);
    } else if (c.level === 'low') {
      add('correlation_low', 'up', `Your coins move fairly independently (average correlation ${num(c.avg, L, 2)}): good for diversification.`, `Монеты двигаются довольно независимо (средняя корреляция ${num(c.avg, L, 2)}): это хорошо для диверсификации.`);
    }
  }

  if (p.mostVolatile && p.coins > 2) {
    add('most_volatile', 'neutral', `Most volatile: ${p.mostVolatile.symbol} (typical daily swing ±${num(p.mostVolatile.dailyVolPct, L)}%).`, `Самая волатильная: ${p.mostVolatile.symbol} (типичный дневной размах ±${num(p.mostVolatile.dailyVolPct, L)}%).`, [p.mostVolatile.symbol]);
  }
  return out;
}

const RISK_WORD = {
  en: { low: 'low', medium: 'medium', high: 'high' },
  ru: { low: 'низкий', medium: 'средний', high: 'высокий' },
};

/** Общий вывод: расклад по направлениям + уровень риска. */
function portfolioOverall(items, p, lang = 'en') {
  const L = Lang(lang);
  const base = templateOverall(items, L);
  if (!p) return base;
  const risk = L === 'ru'
    ? `Уровень риска портфеля: ${RISK_WORD.ru[p.riskLevel]} (типичный дневной размах около ±${num(p.avgDailyVolPct, L)}%).`
    : `Portfolio risk level: ${RISK_WORD.en[p.riskLevel]} (typical daily swing about ±${num(p.avgDailyVolPct, L)}%).`;
  return `${base} ${risk}`;
}

function templateOverall(items, lang = 'en') {
  const L = Lang(lang);
  const ok = items.filter((i) => i.status !== 'no_data' && i.forecasts && i.forecasts.length);
  if (!ok.length) return L === 'ru' ? 'Недостаточно данных для оценки.' : 'Not enough data for an estimate.';
  const first = (i) => i.forecasts[0];
  const up = ok.filter((i) => first(i).direction === 'up').length;
  const down = ok.filter((i) => first(i).direction === 'down').length;
  const flat = ok.length - up - down;
  return L === 'ru'
    ? `Из ${ok.length} монет: ${up} с уклоном вверх, ${down} с уклоном вниз, ${flat} в боковике.`
    : `Of ${ok.length} coins: ${up} lean up, ${down} lean down, ${flat} range-bound.`;
}

/**
 * LLM-пояснения через любой OpenAI-совместимый endpoint (Groq / OpenRouter free / локальный Ollama).
 * Числа из LLM НЕ берутся — только текст. Любая ошибка => бросаем, вызывающий код использует шаблон.
 */
async function llmNarrative({ ai, items, lang, http = axios }) {
  if (!ai.llmEnabled || !ai.llmApiKey) throw new Error('llm_disabled');
  const compact = items
    .filter((i) => i.forecasts && i.forecasts.length)
    .map((i) => ({
      symbol: i.symbol,
      forecasts: i.forecasts.map((f) => ({
        horizon: f.horizon,
        direction: f.direction,
        probUp: f.probUp,
        medianPct: f.expectedChangePct,
        rangePct: f.rangePct,
        confidence: f.confidence,
        rsi14: f.signals.rsi14,
      })),
    }));
  if (!compact.length) throw new Error('nothing_to_explain');

  const language = lang === 'ru' ? 'Russian' : 'English';
  const system =
    'You are a cautious crypto market analyst. You receive numeric statistical forecasts. ' +
    'Explain them briefly in plain language. Use ONLY the numbers provided; never invent prices or numbers. ' +
    'Never give investment advice or say "buy"/"sell". Mention uncertainty. ' +
    `Answer in ${language}. Return strictly JSON: {"overall": string, "coins": {"<SYMBOL>": string}}. ` +
    'Each coin text <= 220 characters, overall <= 300 characters.';
  const r = await http.post(
    `${ai.llmBaseUrl}/chat/completions`,
    {
      model: ai.llmModel,
      temperature: 0.3,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(compact) },
      ],
    },
    { headers: { Authorization: `Bearer ${ai.llmApiKey}` }, timeout: ai.llmTimeoutMs },
  );
  const text = r.data && r.data.choices && r.data.choices[0] && r.data.choices[0].message && r.data.choices[0].message.content;
  if (!text) throw new Error('llm_empty');
  const m = /\{[\s\S]*\}/.exec(text);
  const parsed = JSON.parse(m ? m[0] : text);
  const clip = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
  const coins = {};
  for (const [k, v] of Object.entries(parsed.coins || {})) {
    const t = clip(v, 260);
    if (t) coins[String(k).toUpperCase()] = t;
  }
  const overall = clip(parsed.overall, 360);
  if (!overall && !Object.keys(coins).length) throw new Error('llm_bad_shape');
  return { overall, coins };
}

module.exports = { templateSummary, templateOverall, coinReasons, portfolioInsights, portfolioOverall, llmNarrative };
