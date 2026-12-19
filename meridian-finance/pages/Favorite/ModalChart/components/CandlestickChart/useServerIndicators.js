import { useEffect, useMemo, useRef, useState } from 'react';
import { PremiumApi, isSubscriptionRequired, normalizeError } from '../../../../../services/premium/PremiumApi';
import { usePremium } from '../../../../../services/premium/PremiumProvider';

const SERVER_IDS = ['nw', 'ma', 'pro', 'alpha'];
const DEBOUNCE_MS = 150;

/**
 * Индикаторы считаются ТОЛЬКО на сервере (премиум-функция). Хук:
 *  - отправляет свечи на POST /api/indicators/compute только для включённых и разрешённых индикаторов;
 *  - кэширует результат для текущих свечей/параметров (переключение кнопок не вызывает повторный запрос);
 *  - при 402 синхронизирует статус подписки и возвращает denied=true.
 *
 * @param {object[]} data     свечи {time, open, high, low, close, volume}
 * @param {{nw:boolean, ma:boolean, pro:boolean, alpha:boolean}} wanted включённые пользователем
 * @param {{nw?:{bandwidth:number,mult:number}, ma?:{mode:string}}} params
 */
export function useServerIndicators(data, wanted, params) {
  const { allowedIndicators, handleSubscriptionRequired } = usePremium();
  const [store, setStore] = useState({ key: null, results: {} });
  const [status, setStatus] = useState({ loading: false, error: null, denied: false });
  const reqId = useRef(0);

  const paramsKey = JSON.stringify(params);
  const dataKey = useMemo(() => {
    if (!data || data.length < 2) return null;
    const first = data[0];
    const last = data[data.length - 1];
    return `${data.length}|${first.time}|${last.time}|${last.close}|${paramsKey}`;
  }, [data, paramsKey]);

  const allowedKey = allowedIndicators.join(',');
  // Что нужно посчитать: включено + разрешено сервером
  const need = SERVER_IDS.filter((id) => wanted[id] && allowedIndicators.includes(id));
  const needKey = need.join(',');

  useEffect(() => {
    if (!dataKey || !need.length) return undefined;
    const have = store.key === dataKey ? store.results : {};
    const missing = need.filter((id) => !(id in have));
    if (!missing.length) return undefined;

    const myReq = ++reqId.current;
    const timer = setTimeout(async () => {
      setStatus({ loading: true, error: null, denied: false });
      try {
        const candles = data.map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        }));
        const r = await PremiumApi.computeIndicators({ indicators: missing, candles, params });
        if (myReq !== reqId.current) return; // устарел
        setStore((prev) => ({
          key: dataKey,
          results: { ...(prev.key === dataKey ? prev.results : {}), ...r.result },
        }));
        setStatus({ loading: false, error: null, denied: false });
      } catch (e) {
        if (myReq !== reqId.current) return;
        if (isSubscriptionRequired(e)) {
          handleSubscriptionRequired(); // сервер говорит «подписки нет» — обновим статус в UI
          setStatus({ loading: false, error: null, denied: true });
        } else {
          setStatus({ loading: false, error: normalizeError(e).message, denied: false });
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey, needKey, allowedKey, store.key]);

  const current = store.key === dataKey ? store.results : {};
  return {
    nw: wanted.nw ? current.nw || null : null,
    ma: wanted.ma ? current.ma || null : null,
    pro: wanted.pro ? current.pro || null : null,
    alpha: wanted.alpha ? current.alpha || null : null,
    loading: status.loading,
    error: status.error,
    denied: status.denied,
    allowed: {
      nw: allowedIndicators.includes('nw'),
      vp: allowedIndicators.includes('vp'),
      ma: allowedIndicators.includes('ma'),
      pro: allowedIndicators.includes('pro'),
      alpha: allowedIndicators.includes('alpha'),
    },
  };
}
