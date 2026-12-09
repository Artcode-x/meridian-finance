'use strict';
/**
 * Каталог индикаторов. ВСЕ индикаторы — платные (требуют entitlement premium).
 * Значения params/labels синхронизированы с клиентом (CandlestickChart).
 *
 * vp (VOL, профиль объёма): это чисто визуальная гистограмма по уже загруженным
 * свечам, зависящая от окна просмотра (скролл/зум). Сервер выдаёт на неё доступ
 * (gating), саму отрисовку делает клиент: serverCompute=false.
 */
const INDICATORS = [
  { id: 'nw', label: 'NW', name: 'Nadaraya-Watson Envelope', serverCompute: true },
  { id: 'vp', label: 'VOL', name: 'Volume profile', serverCompute: false },
  { id: 'ma', label: 'TREND', name: 'MA cross + Bollinger', serverCompute: true },
  { id: 'pro', label: 'FLOW', name: 'Flow (EMA50/200 + Donchian)', serverCompute: true },
  { id: 'alpha', label: 'SCALP', name: 'Alpha confluence', serverCompute: true },
];

const INDICATOR_IDS = INDICATORS.map((i) => i.id);

// Было в клиенте (CandlestickChart.js: NW_*, MA_OPTIONS) — теперь живёт на сервере.
const NW_DEFAULTS = { bandwidth: 8, mult: 3, window: 500 };
const NW_LIMITS = { bandwidth: [1, 50], mult: [0.5, 10] };

const MA_MODES = ['or', 'ma', 'bb', 'and'];
const MA_DEFAULT_MODE = 'or';
const MA_OPTIONS = {
  fast: 50,
  slow: 200,
  maType: 'ema',
  bbLen: 20,
  bbMult: 2,
  bbReentry: true,
  bbBounceAtr: 0.5,
  confirmBars: 2,
  minGapPct: 0.3,
  maxWait: 8,
  useRsi: true,
  rsiLen: 14,
  rsiHigh: 70,
  rsiLow: 30,
  atrLen: 14,
  stopAtr: 2.5,
  takeAtr: 5,
  useTrendFilter: true,
  trendLen: 200,
  useVolumeFilter: false,
  volumeLen: 20,
  volumeMult: 1.2,
  useContinuation: true,
  continuationBars: 5,
  cooldownBars: 3,
  rsiSellMax: 55,
  rsiBuyMin: 45,
  useRegimeFilter: true,
  useAntiKnife: true,
  useAntiDoubleBottom: true,
  structureBouncePct: 1.5,
  structureLookback: 15,
  useAntiFreefall: true,
  stopCooldownBars: 12,
};

const MAX_CANDLES = 1500;
const MIN_CANDLES = 2;

module.exports = {
  INDICATORS,
  INDICATOR_IDS,
  NW_DEFAULTS,
  NW_LIMITS,
  MA_MODES,
  MA_DEFAULT_MODE,
  MA_OPTIONS,
  MAX_CANDLES,
  MIN_CANDLES,
};
