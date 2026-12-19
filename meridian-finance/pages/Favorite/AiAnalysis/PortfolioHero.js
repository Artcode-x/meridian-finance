import { Ionicons } from "@expo/vector-icons"
import { LinearGradient } from "expo-linear-gradient"
import React from "react"
import { View, StyleSheet } from "react-native"
import { accent, sentiment, RISK, soft } from "./aiTheme"
import { Bullet } from "./CoinCard"
import { Surface, Text } from "../../../components/ui"
import { colors, space } from "../../../theme"

// Шкала «медвежий — бычий»: маркер по средней вероятности роста (0.35..0.65 → вся ширина)
const SentimentMeter = ({ p }) => {
  const pos = Math.max(0, Math.min(1, ((p ?? 0.5) - 0.35) / 0.3))
  return (
    <View style={{ marginTop: space[3] }}>
      <View>
        <LinearGradient
          colors={[colors.down.fg, colors.gold[500], colors.up.fg]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.meter}
        />
        <View style={[styles.marker, { left: `${pos * 100}%` }]} />
      </View>
      <View style={styles.meterLabels}>
        <Text variant='small' color='down'>
          Bearish
        </Text>
        <Text variant='small' color='tertiary'>
          Neutral
        </Text>
        <Text variant='small' color='up'>
          Bullish
        </Text>
      </View>
    </View>
  )
}

const Count = ({ icon, tone, n, label }) => (
  <View style={[styles.count, { backgroundColor: soft(tone, 0.1), borderColor: soft(tone, 0.3) }]}>
    <Ionicons name={icon} size={16} color={accent(tone)} />
    <Text variant='h2' style={{ color: accent(tone), marginHorizontal: space[2] }} tabular>
      {n}
    </Text>
    <Text variant='small' color='secondary'>
      {label}
    </Text>
  </View>
)

const RiskMeter = ({ level, vol }) => {
  const r = RISK[level]
  if (!r) return null
  return (
    <View style={{ marginTop: space[4] }}>
      <View style={styles.riskHead}>
        <Text variant='label' color='tertiary'>
          PORTFOLIO RISK
        </Text>
        <Text variant='caption' style={{ color: accent(r.tone) }}>
          {r.label}
        </Text>
      </View>
      <View style={styles.riskBars}>
        {[1, 2, 3].map((i) => (
          <View key={i} style={[styles.riskSeg, { backgroundColor: i <= r.level ? accent(r.tone) : colors.surface[3] }]} />
        ))}
      </View>
      {vol != null && (
        <Text variant='small' color='tertiary' style={{ marginTop: space[1] }}>
          Typical daily move of about ±{vol}%
        </Text>
      )}
    </View>
  )
}

/** Верхняя карточка: общий настрой, расклад по монетам, риск и главные выводы. */
const PortfolioHero = ({ data }) => {
  const pf = data.portfolio || {}
  const s = sentiment(pf.avgProbUp)
  const c = accent(s.tone)
  const counts = pf.counts || {}
  return (
    <Surface variant='goldCase' radius='lg' style={{ marginBottom: space[3] }}>
      <View style={{ padding: space[4] }}>
        <Text variant='label' color='gold'>
          PORTFOLIO OUTLOOK
        </Text>
        <Text variant='display' style={{ color: c, marginTop: space[1] }}>
          {s.label}
        </Text>
        {pf.avgProbUp != null && (
          <Text variant='caption' color='secondary'>
            Average chance of growth: {Math.round(pf.avgProbUp * 100)}%
          </Text>
        )}
        <SentimentMeter p={pf.avgProbUp} />

        <View style={styles.counts}>
          <Count icon='trending-up' tone='up' n={counts.up || 0} label='growth' />
          <Count icon='swap-horizontal' tone='neutral' n={counts.sideways || 0} label='flat' />
          <Count icon='trending-down' tone='down' n={counts.down || 0} label='decline' />
        </View>

        <RiskMeter level={pf.riskLevel} vol={pf.avgDailyVolPct} />

        {!!data.overall && (
          <Text variant='body' color='secondary' style={{ marginTop: space[4] }}>
            {data.overall}
          </Text>
        )}
        {!!pf.insights?.length && (
          <View style={{ marginTop: space[2] }}>
            {pf.insights.map((i) => (
              <Bullet key={i.code} tone={i.tone} text={i.text} />
            ))}
          </View>
        )}
      </View>
    </Surface>
  )
}

const styles = StyleSheet.create({
  meter: { height: 8 },
  marker: {
    position: "absolute",
    top: -4,
    width: 4,
    height: 16,
    marginLeft: -2,
    backgroundColor: colors.text.primary,
    borderWidth: 1,
    borderColor: colors.bg[1]
  },
  meterLabels: { flexDirection: "row", justifyContent: "space-between", marginTop: space[2] },
  counts: { flexDirection: "row", gap: space[2], marginTop: space[4] },
  count: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", padding: space[2], borderWidth: StyleSheet.hairlineWidth },
  riskHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  riskBars: { flexDirection: "row", gap: 3, marginTop: space[2] },
  riskSeg: { flex: 1, height: 6 }
})

export default PortfolioHero
