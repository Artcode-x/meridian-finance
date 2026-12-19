import { colors, toneColors } from "../../../theme"

export const DIRECTION = {
  up: { label: "Upward bias", short: "Growth", tone: "up", icon: "trending-up" },
  down: { label: "Downward bias", short: "Decline", tone: "down", icon: "trending-down" },
  sideways: { label: "Sideways", short: "Flat", tone: "neutral", icon: "swap-horizontal" }
}

export const CONFIDENCE = { low: 1, medium: 2, high: 3 }
export const CONFIDENCE_LABEL = { low: "Low", medium: "Medium", high: "High" }

export const RISK = {
  low: { label: "Low risk", tone: "up", level: 1 },
  medium: { label: "Medium risk", tone: "warning", level: 2 },
  high: { label: "High risk", tone: "down", level: 3 }
}

export const HORIZON_LABEL = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" }

// Основной акцентный цвет по тону. Нейтральный — золотой (фирменный), а не серый
export const accent = (tone) => (tone === "up" || tone === "down" ? colors[tone].fg : colors.gold[500])
export const soft = (tone, a = 0.14) => {
  const hex = accent(tone)
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

// Общий настрой по средней вероятности роста
export const sentiment = (p) => {
  if (p == null) return { label: "No clear picture", tone: "neutral" }
  if (p >= 0.58) return { label: "Bullish", tone: "up" }
  if (p >= 0.53) return { label: "Mildly bullish", tone: "up" }
  if (p > 0.47) return { label: "Neutral", tone: "neutral" }
  if (p > 0.42) return { label: "Mildly bearish", tone: "down" }
  return { label: "Bearish", tone: "down" }
}

export const TONE_ICON = {
  up: "trending-up",
  down: "trending-down",
  warning: "alert-circle-outline",
  neutral: "information-circle-outline"
}

export const toneOf = (t) => toneColors[t] || toneColors.neutral

export const signedPct = (n) => {
  const v = Number(n) || 0
  return `${v > 0 ? "+" : ""}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`
}
