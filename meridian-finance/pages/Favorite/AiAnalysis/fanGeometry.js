// Геометрия графика «история + веер прогноза». Чистые функции без React — удобно тестировать.

const f1 = (n) => n.toFixed(1)

const smooth = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${f1(x)} ${f1(y)}`).join(" ")

// Замкнутый многоугольник между верхней и нижней границей веера
const band = (top, bottom) => `${smooth(top)} ${smooth([...bottom].reverse()).replace(/^M/, "L")} Z`

/**
 * history — массив цен (последняя = «сейчас»); fan — [{t, low, q1, median, q3, high}] (t от 0 до 1);
 * histShare — доля ширины под историю (0..1), остальное — веер.
 */
export const buildFanGeometry = ({ history, fan, width, height, histShare = 0.6, padX = 2, padY = 10 }) => {
  if (!history || history.length < 2 || !fan || fan.length < 2 || !(width > 0) || !(height > 0)) return null

  let min = Infinity
  let max = -Infinity
  for (const v of history) {
    if (v < min) min = v
    if (v > max) max = v
  }
  for (const p of fan) {
    if (p.low < min) min = p.low
    if (p.high > max) max = p.high
  }
  const pad = (max - min) * 0.08 || max * 0.01 || 1
  min -= pad
  max += pad

  const innerW = width - padX * 2
  const innerH = height - padY * 2
  const nowX = padX + innerW * histShare
  const yOf = (v) => padY + innerH - ((v - min) / (max - min)) * innerH
  const histX = (i) => padX + (i / (history.length - 1)) * (nowX - padX)
  const fanX = (t) => nowX + t * (padX + innerW - nowX)

  const hist = history.map((v, i) => [histX(i), yOf(v)])
  const line = smooth(hist)
  const area = `${line} L${f1(nowX)} ${f1(height)} L${f1(padX)} ${f1(height)} Z`

  const pick = (k) => fan.map((p) => [fanX(p.t), yOf(p[k])])
  const last = fan[fan.length - 1]

  return {
    line,
    area,
    outer: band(pick("high"), pick("low")),
    inner: band(pick("q3"), pick("q1")),
    median: smooth(pick("median")),
    nowX,
    nowY: yOf(history[history.length - 1]),
    endX: fanX(last.t),
    endY: yOf(last.median),
    highY: yOf(last.high),
    lowY: yOf(last.low)
  }
}

// Доля ширины под историю: сколько часов истории относительно часов прогноза
export const histShareFor = ({ historyLen, intervalHours, horizonHours }) => {
  const h = historyLen * intervalHours
  return Math.max(0.35, Math.min(0.75, h / (h + horizonHours)))
}

export const horizonHours = (h) => (h === "7d" ? 168 : h === "30d" ? 720 : parseInt(h, 10) || 24)
export const intervalHours = (i) => (i === "4h" ? 4 : i === "1d" ? 24 : parseInt(i, 10) || 1)
