import React, { useMemo, useState } from "react"
import { View, StyleSheet } from "react-native"
import Svg, { Path, Line, Circle, Defs, LinearGradient, Stop } from "react-native-svg"
import { accent } from "./aiTheme"
import { buildFanGeometry, histShareFor, horizonHours, intervalHours } from "./fanGeometry"
import { Text } from "../../../components/ui"
import { colors, goldAlpha, space } from "../../../theme"

let uid = 0

const pastLabel = (f) => {
  const hours = (f?.history?.length || 0) * intervalHours(f?.interval)
  return hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours}h`
}
const HEIGHT = 168

/**
 * График: слева история цены, справа «веер» прогноза.
 * Тёмная широкая зона — 80% сценариев (p10–p90), яркая узкая — 50% (p25–p75), пунктир — медиана.
 */
const FanChart = ({ f, tone = "neutral" }) => {
  const id = useMemo(() => `fan${uid++}`, [])
  const [w, setW] = useState(0)

  const share = f?.history
    ? histShareFor({
        historyLen: f.history.length,
        intervalHours: intervalHours(f.interval),
        horizonHours: horizonHours(f.horizon)
      })
    : 0.6
  const geo = useMemo(
    () => (w > 0 ? buildFanGeometry({ history: f?.history, fan: f?.fan, width: w, height: HEIGHT, histShare: share }) : null),
    [w, f, share]
  )
  const c = accent(tone)
  const grid = [0.25, 0.5, 0.75]

  return (
    <View onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}>
      <View style={{ height: HEIGHT }}>
        {geo && (
          <Svg width={w} height={HEIGHT}>
            <Defs>
              <LinearGradient id={`${id}h`} x1='0' y1='0' x2='0' y2='1'>
                <Stop offset='0' stopColor={colors.text.primary} stopOpacity='0.16' />
                <Stop offset='1' stopColor={colors.text.primary} stopOpacity='0' />
              </LinearGradient>
              <LinearGradient id={`${id}f`} x1='0' y1='0' x2='1' y2='0'>
                <Stop offset='0' stopColor={c} stopOpacity='0.05' />
                <Stop offset='1' stopColor={c} stopOpacity='0.22' />
              </LinearGradient>
              <LinearGradient id={`${id}i`} x1='0' y1='0' x2='1' y2='0'>
                <Stop offset='0' stopColor={c} stopOpacity='0.12' />
                <Stop offset='1' stopColor={c} stopOpacity='0.38' />
              </LinearGradient>
            </Defs>

            {grid.map((g) => (
              <Line
                key={g}
                x1={0}
                x2={w}
                y1={HEIGHT * g}
                y2={HEIGHT * g}
                stroke={colors.line.subtle}
                strokeWidth={1}
              />
            ))}

            <Path d={geo.area} fill={`url(#${id}h)`} />
            <Path d={geo.outer} fill={`url(#${id}f)`} />
            <Path d={geo.inner} fill={`url(#${id}i)`} />

            <Line
              x1={geo.nowX}
              x2={geo.nowX}
              y1={0}
              y2={HEIGHT}
              stroke={goldAlpha(0.5)}
              strokeWidth={1}
              strokeDasharray='3,4'
            />

            <Path
              d={geo.line}
              stroke={colors.text.primary}
              strokeWidth={1.6}
              fill='none'
              strokeLinejoin='round'
              strokeLinecap='round'
            />
            <Path d={geo.median} stroke={c} strokeWidth={2} strokeDasharray='6,4' fill='none' strokeLinecap='round' />

            <Circle cx={geo.nowX} cy={geo.nowY} r={7} fill={goldAlpha(0.25)} />
            <Circle cx={geo.nowX} cy={geo.nowY} r={3.5} fill={colors.gold[400]} />
            <Circle cx={geo.endX - 3} cy={geo.endY} r={4} fill={c} stroke={colors.bg[1]} strokeWidth={1.5} />
          </Svg>
        )}
      </View>

      <View style={styles.axis}>
        <View style={{ flex: share }}>
          <Text variant='small' color='tertiary'>
            Past {pastLabel(f)}
          </Text>
        </View>
        <View style={{ flex: 1 - share, alignItems: "flex-end" }}>
          <Text variant='small' color='gold'>
            Next {f?.horizon === "7d" ? "7 days" : f?.horizon}
          </Text>
        </View>
      </View>

      <View style={styles.legend}>
        <LegendDot color={c} alpha={0.55} label='50% of outcomes' />
        <LegendDot color={c} alpha={0.22} label='80% of outcomes' />
        <LegendDot color={c} dashed label='Most likely' />
      </View>
    </View>
  )
}

const LegendDot = ({ color, alpha = 1, dashed, label }) => (
  <View style={styles.legendItem}>
    {dashed ? (
      <View style={[styles.dash, { borderColor: color }]} />
    ) : (
      <View style={[styles.swatch, { backgroundColor: color, opacity: alpha }]} />
    )}
    <Text variant='small' color='tertiary'>
      {label}
    </Text>
  </View>
)

const styles = StyleSheet.create({
  axis: { flexDirection: "row", marginTop: space[1] },
  legend: { flexDirection: "row", flexWrap: "wrap", marginTop: space[2], gap: space[3] },
  legendItem: { flexDirection: "row", alignItems: "center" },
  swatch: { width: 12, height: 8, marginRight: 5 },
  dash: { width: 12, height: 0, borderTopWidth: 2, borderStyle: "dashed", marginRight: 5 }
})

export default FanChart
