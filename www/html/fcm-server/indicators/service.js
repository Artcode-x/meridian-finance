'use strict';
const { computeNW } = require('./lib/computeNW');
const { computeMACross } = require('./lib/computeMACross');
const { computePROIndicator } = require('./lib/computePROIndicator');
const { computeAlpha } = require('./lib/computeAlpha');
const { HttpError } = require('../shared/http');
const C = require('./catalog');

const clamp = (v, [lo, hi], def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};

/** Проверка и нормализация свечей {time, open, high, low, close, volume}. */
function sanitizeCandles(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, 'bad_candles', 'candles должен быть массивом');
  if (raw.length < C.MIN_CANDLES) throw new HttpError(400, 'bad_candles', 'Слишком мало свечей');
  if (raw.length > C.MAX_CANDLES) throw new HttpError(400, 'bad_candles', `Максимум ${C.MAX_CANDLES} свечей`);
  const out = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] || {};
    const o = Number(c.open), h = Number(c.high), l = Number(c.low), cl = Number(c.close);
    const v = c.volume === undefined || c.volume === null ? 0 : Number(c.volume);
    if (![o, h, l, cl, v].every(Number.isFinite)) {
      throw new HttpError(400, 'bad_candles', `Некорректная свеча #${i}`);
    }
    out[i] = { time: c.time, open: o, high: h, low: l, close: cl, volume: v };
  }
  return out;
}

/** Реестр расчётов. Ключ — id индикатора из каталога. */
const COMPUTE = {
  nw: (data, params = {}) => {
    const p = params.nw || {};
    return computeNW(
      data,
      clamp(p.bandwidth, C.NW_LIMITS.bandwidth, C.NW_DEFAULTS.bandwidth),
      clamp(p.mult, C.NW_LIMITS.mult, C.NW_DEFAULTS.mult),
      C.NW_DEFAULTS.window,
    );
  },
  ma: (data, params = {}) => {
    const p = params.ma || {};
    const mode = C.MA_MODES.includes(p.mode) ? p.mode : C.MA_DEFAULT_MODE;
    return computeMACross(data, { ...C.MA_OPTIONS, mode });
  },
  pro: (data) => computePROIndicator(data),
  alpha: (data) => computeAlpha(data),
};

/**
 * @param {string[]} ids запрошенные индикаторы (уже проверены на доступ)
 * @returns {Record<string, object|null>} результат по id (null — недостаточно данных)
 */
function computeIndicators(ids, rawCandles, params) {
  const data = sanitizeCandles(rawCandles);
  const result = {};
  for (const id of ids) {
    const fn = COMPUTE[id];
    if (!fn) continue; // vp и прочие клиентские — без расчёта
    try {
      result[id] = fn(data, params);
    } catch (e) {
      // Один сбойный индикатор не должен ронять остальные
      result[id] = null;
    }
  }
  return { result, candles: data.length, lastTime: data[data.length - 1].time || null };
}

module.exports = { computeIndicators, sanitizeCandles, COMPUTE };
