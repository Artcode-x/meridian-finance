'use strict';
/**
 * Свечи для прогноза. Источник — публичный API Binance (бесплатно, без ключа).
 * Несколько зеркал по очереди (AI_MARKET_DATA_URLS): api.binance.com может быть недоступен
 * с некоторых хостингов (гео-блок), data-api.binance.vision — публичное зеркало market data.
 */
const axios = require('axios');

async function fetchCandles({ baseUrls, symbol, interval, limit = 300, http = axios, timeout = 8000 }) {
  let lastErr = null;
  for (const base of baseUrls) {
    try {
      const r = await http.get(`${base}/api/v3/klines`, {
        params: { symbol: `${symbol}USDT`, interval, limit },
        timeout,
      });
      if (!Array.isArray(r.data) || r.data.length === 0) throw new Error('empty klines');
      return r.data.map((k) => ({
        time: Number(k[0]),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('market data unavailable');
}

module.exports = { fetchCandles };
