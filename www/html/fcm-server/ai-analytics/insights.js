'use strict';
/**
 * Доп. метрики по монетам и портфелю: считаются локально из уже загруженных свечей,
 * без новых внешних запросов и без LLM. Возвращают только числа; тексты — в narrative.js.
 */

const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const round = (x, d = 2) => +x.toFixed(d);

/** Длительность горизонта в часах (для приведения волатильности к «дневной»). */
const horizonHours = (horizon) => (horizon === '7d' ? 168 : 24);

/** Волатильность горизонта (σ, %) -> типичное дневное движение, %. */
function dailyVolPct(forecast) {
  if (!forecast || !Number.isFinite(forecast.volatilityPct)) return null;
  return round(forecast.volatilityPct / Math.sqrt(horizonHours(forecast.horizon) / 24));
}

/** Изменение цены за N часов по лучшему доступному интервалу свечей, %. */
function changeOver(byInterval, hours) {
  for (const [interval, stepH] of [['1h', 1], ['4h', 4]]) {
    const cs = byInterval[interval];
    if (!cs) continue;
    const back = Math.round(hours / stepH);
    if (cs.length > back) {
      const last = cs[cs.length - 1].close;
      const prev = cs[cs.length - 1 - back].close;
      if (prev > 0 && last > 0) return round((last / prev - 1) * 100);
    }
  }
  return null;
}

/** Статистика монеты по свечам { '1h': [...], '4h': [...] }. Любое поле может быть null. */
function coinStats(byInterval) {
  const c1 = byInterval['1h'];
  const c4 = byInterval['4h'];
  const stats = {
    change24h: changeOver(byInterval, 24),
    change7d: changeOver(byInterval, 168),
    change30d: changeOver(byInterval, 720),
    drawdown: null,
    volumeRatio: null,
  };

  const base = c4 || c1;
  if (base && base.length >= 30) {
    const stepH = c4 ? 4 : 1;
    const maxClose = Math.max(...base.map((c) => c.close));
    const last = base[base.length - 1].close;
    if (maxClose > 0 && last > 0) {
      stats.drawdown = { pct: round((last / maxClose - 1) * 100), days: Math.max(1, Math.round((base.length * stepH) / 24)) };
    }
  }

  // Объём последних 24 часов против среднего за сутки на предыдущем отрезке
  if (c1 && c1.length >= 72) {
    const vols = c1.map((c) => c.volume).filter((v) => Number.isFinite(v));
    if (vols.length >= 72) {
      const recent = vols.slice(-24).reduce((s, v) => s + v, 0);
      const prev = vols.slice(0, -24);
      const prevDaily = (prev.reduce((s, v) => s + v, 0) / prev.length) * 24;
      if (prevDaily > 0) stats.volumeRatio = round(recent / prevDaily);
    }
  }
  return stats;
}

/** Статистика по ряду часовых цен, присланному клиентом (fallback). */
function statsFromPrices(prices) {
  const last = prices[prices.length - 1];
  const chg = (back) => {
    if (prices.length <= back) return null;
    const prev = prices[prices.length - 1 - back];
    return prev > 0 && last > 0 ? round((last / prev - 1) * 100) : null;
  };
  return { change24h: chg(24), change7d: chg(168), change30d: null, drawdown: null, volumeRatio: null };
}

/** Лог-доходности по закрытиям (для корреляций). */
function logReturns(closes) {
  const out = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) out.push(Math.log(closes[i] / closes[i - 1]));
  }
  return out;
}

/** Корреляция Пирсона по общему «хвосту» двух рядов; null если данных мало. */
function pearson(a, b, minLen = 48) {
  const n = Math.min(a.length, b.length);
  if (n < minLen) return null;
  const x = a.slice(-n);
  const y = b.slice(-n);
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

const meanProbUp = (item) => mean(item.forecasts.map((f) => f.probUp));

/**
 * Сводка по портфелю (только числа/коды).
 * @param {object[]} items результаты analyzeCoin
 * @param {Record<string,number[]>} returns symbol -> лог-доходности (часовые)
 * @param {Record<string,number>} values symbol -> условная стоимость позиции (любая валюта; только для долей)
 */
function buildPortfolio({ items, returns = {}, values = {} }) {
  const usable = items.filter((i) => i.forecasts.length);
  if (!usable.length) return null;

  // Веса: по стоимости позиций, если клиент прислал; иначе поровну
  const total = usable.reduce((s, i) => s + (values[i.symbol] > 0 ? values[i.symbol] : 0), 0);
  const weighted = total > 0;
  const weightOf = (i) => (weighted ? (values[i.symbol] > 0 ? values[i.symbol] : 0) / total : 1 / usable.length);
  for (const i of items) i.weightPct = weighted && i.forecasts.length ? round(weightOf(i) * 100, 1) : null;

  // Рейтинг по средней вероятности роста
  const ranking = usable
    .map((i) => ({ symbol: i.symbol, probUp: round(meanProbUp(i), 3) }))
    .sort((a, b) => b.probUp - a.probUp);
  const top = ranking[0];
  const bottom = ranking[ranking.length - 1];
  const strongest = ranking.length > 1 && top.probUp >= 0.53 ? top : null;
  const weakest = ranking.length > 1 && bottom.probUp <= 0.47 && bottom.symbol !== (strongest && strongest.symbol) ? bottom : null;

  // Волатильность и риск
  const vols = usable.map((i) => ({ symbol: i.symbol, dailyVolPct: dailyVolPct(i.forecasts[0]) || 0, w: weightOf(i) }));
  const avgDailyVolPct = round(vols.reduce((s, v) => s + v.w * v.dailyVolPct, 0));
  const riskLevel = avgDailyVolPct >= 6 ? 'high' : avgDailyVolPct >= 3 ? 'medium' : 'low';
  const volTop = [...vols].sort((a, b) => b.dailyVolPct - a.dailyVolPct)[0];
  const mostVolatile = usable.length > 1 && volTop.dailyVolPct > 0 ? { symbol: volTop.symbol, dailyVolPct: volTop.dailyVolPct } : null;

  // Корреляции
  let correlation = null;
  if (usable.length > 1) {
    const pairs = [];
    for (let i = 0; i < usable.length; i++) {
      for (let j = i + 1; j < usable.length; j++) {
        const a = returns[usable[i].symbol], b = returns[usable[j].symbol];
        const c = a && b ? pearson(a, b) : null;
        if (c !== null) pairs.push({ a: usable[i].symbol, b: usable[j].symbol, corr: round(c) });
      }
    }
    if (pairs.length) {
      const avg = round(mean(pairs.map((p) => p.corr)));
      correlation = {
        avg,
        level: avg >= 0.8 ? 'high' : avg >= 0.5 ? 'medium' : 'low',
        pairs: pairs.filter((p) => p.corr >= 0.85).sort((p, q) => q.corr - p.corr).slice(0, 3),
      };
    }
  }

  // Концентрация (только если известны доли)
  let concentration = null;
  if (weighted && usable.length > 1) {
    const heavy = [...usable].sort((a, b) => weightOf(b) - weightOf(a))[0];
    const share = round(weightOf(heavy) * 100, 1);
    concentration = { symbol: heavy.symbol, sharePct: share, level: share >= 60 ? 'high' : share >= 40 ? 'medium' : 'low' };
  }

  // Общий «настрой»: средняя вероятность роста (с весами) и расклад по направлениям (первый горизонт)
  const avgProbUp = round(usable.reduce((s, i) => s + weightOf(i) * meanProbUp(i), 0), 3);
  const counts = { up: 0, down: 0, sideways: 0 };
  for (const i of usable) counts[i.forecasts[0].direction] = (counts[i.forecasts[0].direction] || 0) + 1;

  return { weighted, coins: usable.length, avgProbUp, counts, ranking, strongest, weakest, riskLevel, avgDailyVolPct, mostVolatile, correlation, concentration };
}

module.exports = { coinStats, statsFromPrices, logReturns, pearson, buildPortfolio, dailyVolPct, meanProbUp, horizonHours };
