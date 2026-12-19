'use strict';
/**
 * Статистический «приблизительный прогноз» движения цены (stat-mc-v1).
 *
 * Это НЕ предсказание будущего, а оценка распределения: трендовый/осцилляторный наклон
 * (небольшой, ограниченный) + волатильность (EWMA) + Монте-Карло по бутстрэпу реальных
 * стандартизованных доходностей (учитывает «толстые хвосты»). Результат — диапазон p10..p90,
 * медиана и вероятность роста. Работает полностью локально: без ключей, лимитов и внешних API.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

function ema(values, len) {
  const k = 2 / (len + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

function rsi(closes, len = 14) {
  if (closes.length <= len) return 50;
  let gain = 0, loss = 0;
  for (let i = 1; i <= len; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= len; loss /= len;
  for (let i = len + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (len - 1) + Math.max(d, 0)) / len;
    loss = (loss * (len - 1) + Math.max(-d, 0)) / len;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

// Детерминированный PRNG (результат стабилен в пределах одной свечи и не «дребезжит» между запросами)
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const MIN_POINTS = 60;
const PATHS = 2000;
const FAN_POINTS = 8; // контрольных точек «веера» прогноза (для графика)
const sig = (x) => Number(x.toPrecision(6));

/**
 * @param {number[]} closes закрытия, от старых к новым (шаг = одна свеча)
 * @param {{steps:number, seedKey:string}} opts steps — сколько свечей составляет горизонт
 */
function forecastHorizon(closes, { steps, seedKey }) {
  if (!Array.isArray(closes) || closes.length < MIN_POINTS) return null;
  const last = closes[closes.length - 1];
  if (!(last > 0)) return null;

  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < MIN_POINTS - 1) return null;

  // Волатильность за шаг: EWMA (λ=0.94) + выборочная за последние 100
  const lambda = 0.94;
  let v = std(rets.slice(0, 20)) ** 2 || 1e-8;
  for (const r of rets.slice(-250)) v = lambda * v + (1 - lambda) * r * r;
  const sigma = Math.max(1e-6, 0.7 * Math.sqrt(v) + 0.3 * std(rets.slice(-100)));

  // Сигналы наклона
  const fastLen = Math.min(20, Math.floor(closes.length / 3));
  const slowLen = Math.min(50, Math.floor(closes.length / 2));
  const eFast = ema(closes.slice(-slowLen * 3), fastLen);
  const eSlow = ema(closes.slice(-slowLen * 3), slowLen);
  const trendZ = Math.tanh(((eFast - eSlow) / eSlow) / (sigma * Math.sqrt(slowLen)));
  const lookback = Math.min(steps * 2, closes.length - 1);
  const momZ = Math.tanh((Math.log(last / closes[closes.length - 1 - lookback])) / (sigma * Math.sqrt(lookback)) / 2);
  const rsiV = rsi(closes.slice(-200), 14);
  const rsiTilt = rsiV > 70 ? -(rsiV - 70) / 30 : rsiV < 30 ? (30 - rsiV) / 30 : 0; // перекупленность/перепроданность
  const score = clamp(0.6 * trendZ + 0.25 * momZ + 0.15 * rsiTilt, -1, 1);

  // Сдвиг ограничен: не более 0.3 σ горизонта
  const muStep = (0.3 * score * sigma) / Math.sqrt(steps);

  // Бутстрэп стандартизованных остатков
  const tail = rets.slice(-250);
  const m = mean(tail), s = std(tail) || sigma;
  const zs = tail.map((r) => (r - m) / s);
  const rnd = mulberry32(hashSeed(seedKey));
  const finals = new Array(PATHS);
  // Контрольные шаги, на которых фиксируем распределение (для веера на графике)
  const cpSteps = [];
  for (let k = 1; k <= FAN_POINTS; k++) {
    const st = Math.max(1, Math.round((steps * k) / FAN_POINTS));
    if (!cpSteps.length || st > cpSteps[cpSteps.length - 1]) cpSteps.push(st);
  }
  const cpVals = cpSteps.map(() => new Array(PATHS));
  let up = 0;
  for (let p = 0; p < PATHS; p++) {
    let sum = 0;
    let c = 0;
    for (let t = 0; t < steps; t++) {
      sum += muStep + sigma * zs[Math.floor(rnd() * zs.length)];
      if (t + 1 === cpSteps[c]) cpVals[c++][p] = sum;
    }
    finals[p] = sum;
    if (sum > 0) up++;
  }
  finals.sort((a, b) => a - b);
  const toPrice = (x) => last * Math.exp(x);
  const pct = (x) => (Math.exp(x) - 1) * 100;
  const q10 = quantile(finals, 0.1), q50 = quantile(finals, 0.5), q90 = quantile(finals, 0.9);
  const probUp = up / PATHS;

  // Веер: квантили цены в контрольных точках; t — доля горизонта (0 = сейчас, 1 = конец)
  const fan = [{ t: 0, low: sig(last), q1: sig(last), median: sig(last), q3: sig(last), high: sig(last) }];
  cpVals.forEach((vals, i) => {
    vals.sort((a, b) => a - b);
    fan.push({
      t: +(cpSteps[i] / steps).toFixed(4),
      low: sig(toPrice(quantile(vals, 0.1))),
      q1: sig(toPrice(quantile(vals, 0.25))),
      median: sig(toPrice(quantile(vals, 0.5))),
      q3: sig(toPrice(quantile(vals, 0.75))),
      high: sig(toPrice(quantile(vals, 0.9))),
    });
  });

  const edge = Math.abs(probUp - 0.5);
  let confidence = edge >= 0.12 ? 'high' : edge >= 0.06 ? 'medium' : 'low';
  if (closes.length < 120 && confidence === 'high') confidence = 'medium';
  if (closes.length < 90) confidence = 'low';

  return {
    steps,
    direction: probUp >= 0.55 ? 'up' : probUp <= 0.45 ? 'down' : 'sideways',
    probUp: +probUp.toFixed(3),
    expectedChangePct: +pct(q50).toFixed(2),
    rangePct: { low: +pct(q10).toFixed(2), high: +pct(q90).toFixed(2) },
    price: { low: toPrice(q10), median: toPrice(q50), high: toPrice(q90) },
    volatilityPct: +(sigma * Math.sqrt(steps) * 100).toFixed(2),
    confidence,
    score: +score.toFixed(3),
    fan,
    signals: { trend: +trendZ.toFixed(3), momentum: +momZ.toFixed(3), rsi14: +rsiV.toFixed(1) },
  };
}

module.exports = { forecastHorizon, rsi, ema, MIN_POINTS };
