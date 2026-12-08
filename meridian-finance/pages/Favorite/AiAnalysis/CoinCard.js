import { Ionicons } from "@expo/vector-icons"
import React, { useState } from "react"
import { View, StyleSheet } from "react-native"
import { accent, soft, DIRECTION, CONFIDENCE, CONFIDENCE_LABEL, HORIZON_LABEL, TONE_ICON, toneOf } from "./aiTheme"
import FanChart from "./FanChart"
import ProbabilityBar from "./ProbabilityBar"
import ScenarioTiles from "./ScenarioTiles"
import { Badge, Chip, PriceText, Text } from "../../../components/ui"
import { colors, space } from "../../../theme"

// Строка-пояснение с иконкой по тону (up / down / warning / neutral)
export const Bullet = ({ tone = "neutral", text }) => (
  <View style={styles.bullet}>
    <Ionicons name={TONE_ICON[tone] || TONE_ICON.neutral} size={14} color={toneOf(tone).fg} style={{ marginTop: 2 }} />
    <Text variant='caption' color='secondary' style={{ flex: 1, marginLeft: space[2] }}>
      {text}
    </Text>
  </View>
)

// Три чёрточки уверенности прогноза
const ConfidenceMeter = ({ level }) => (
  <View style={{ alignItems: "flex-end" }}>
    <View style={styles.bars}>
      {[1, 2, 3].map((i) => (
        <View
          key={i}
          style={[styles.bar, { height: 6 + i * 4, backgroundColor: i <= (CONFIDENCE[level] || 1) ? colors.gold[500] : colors.surface[3] }]}
        />
      ))}
    </View>
    <Text variant='small' color='tertiary' style={{ marginTop: 3 }}>
      {CONFIDENCE_LABEL[level] || level} confidence
    </Text>
  </View>
)

const CoinCard = ({ item }) => {
  const [idx, setIdx] = useState(0)
  const f = item.forecasts[Math.min(idx, item.forecasts.length - 1)]
  const d = f ? DIRECTION[f.direction] || DIRECTION.sideways : DIRECTION.sideways
  const c = accent(d.tone)

  return (
    <View style={styles.card}>
      <View style={[styles.accent, { backgroundColor: f ? c : colors.line.default }]} />
      <View style={styles.body}>
        <View style={styles.head}>
          <View style={{ flex: 1 }}>
            <Text variant='h2'>{item.symbol}</Text>
            {!!item.price && <PriceText value={item.price} variant='caption' color='secondary' />}
          </View>
          {item.weightPct != null && <Badge label={`${item.weightPct}% of portfolio`} tone='neutral' />}
          {item.status === "degraded" && <Badge label='Limited data' tone='warning' style={{ marginLeft: space[1] }} />}
          {item.status === "no_data" && <Badge label='No data' tone='neutral' />}
        </View>

        {!!item.summary && (
          <Text variant='body' color='secondary' style={{ marginTop: space[2] }}>
            {item.summary}
          </Text>
        )}

        {f && (
          <>
            <View style={styles.chips}>
              {item.forecasts.map((x, i) => (
                <Chip
                  key={x.horizon}
                  label={HORIZON_LABEL[x.horizon] || x.horizon}
                  selected={i === idx}
                  onPress={() => setIdx(i)}
                />
              ))}
            </View>

            <View style={[styles.verdict, { backgroundColor: soft(d.tone, 0.1), borderColor: soft(d.tone, 0.35) }]}>
              <View style={[styles.verdictIcon, { backgroundColor: soft(d.tone, 0.2) }]}>
                <Ionicons name={d.icon} size={22} color={c} />
              </View>
              <View style={{ flex: 1, marginLeft: space[3] }}>
                <Text variant='h3' style={{ color: c }}>
                  {d.label}
                </Text>
                <Text variant='small' color='secondary'>
                  Next {HORIZON_LABEL[f.horizon] || f.horizon}
                </Text>
              </View>
              <ConfidenceMeter level={f.confidence} />
            </View>

            {f.fan?.length > 1 && f.history?.length > 1 && (
              <View style={styles.section}>
                <FanChart f={f} tone={d.tone} />
              </View>
            )}
            <View style={styles.section}>
              <ProbabilityBar probUp={f.probUp} />
            </View>
            <View style={styles.section}>
              <ScenarioTiles f={f} />
            </View>
          </>
        )}

        {!!item.reasons?.length && (
          <View style={styles.section}>
            <Text variant='label' color='gold' style={{ marginBottom: space[1] }}>
              WHY
            </Text>
            {item.reasons.map((r) => (
              <Bullet key={r.code} tone={r.tone} text={r.text} />
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface[1],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line.default,
    marginBottom: space[3],
    overflow: "hidden"
  },
  accent: { position: "absolute", left: 0, top: 0, bottom: 0, width: 3 },
  body: { padding: space[4], paddingLeft: space[4] + 3 },
  head: { flexDirection: "row", alignItems: "center" },
  chips: { flexDirection: "row", gap: space[2], marginTop: space[3] },
  verdict: {
    flexDirection: "row",
    alignItems: "center",
    padding: space[3],
    marginTop: space[3],
    borderWidth: StyleSheet.hairlineWidth
  },
  verdictIcon: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20 },
  section: { marginTop: space[4] },
  bullet: { flexDirection: "row", alignItems: "flex-start", marginTop: space[1] },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 3 },
  bar: { width: 5 }
})

export default CoinCard
