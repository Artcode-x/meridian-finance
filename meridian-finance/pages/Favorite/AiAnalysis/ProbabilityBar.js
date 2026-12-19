import { Ionicons } from "@expo/vector-icons"
import React from "react"
import { View, StyleSheet } from "react-native"
import { Text } from "../../../components/ui"
import { colors, space } from "../../../theme"

/** Шанс роста против шанса снижения: две половины полосы пропорционально вероятности. */
const ProbabilityBar = ({ probUp }) => {
  const up = Math.max(0.04, Math.min(0.96, Number(probUp) || 0.5))
  const upPct = Math.round((Number(probUp) || 0.5) * 100)
  return (
    <View>
      <View style={styles.labels}>
        <View style={styles.side}>
          <Ionicons name='caret-up' size={12} color={colors.up.fg} />
          <Text variant='bodyStrong' color='up' tabular style={{ marginHorizontal: 4 }}>
            {upPct}%
          </Text>
          <Text variant='small' color='tertiary'>
            growth
          </Text>
        </View>
        <View style={styles.side}>
          <Text variant='small' color='tertiary'>
            decline
          </Text>
          <Text variant='bodyStrong' color='down' tabular style={{ marginHorizontal: 4 }}>
            {100 - upPct}%
          </Text>
          <Ionicons name='caret-down' size={12} color={colors.down.fg} />
        </View>
      </View>
      <View style={styles.track}>
        <View style={{ flex: up, backgroundColor: colors.up.fg, opacity: 0.9 }} />
        <View style={styles.gap} />
        <View style={{ flex: 1 - up, backgroundColor: colors.down.fg, opacity: 0.9 }} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  labels: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: space[2] },
  side: { flexDirection: "row", alignItems: "center" },
  track: { flexDirection: "row", height: 8, backgroundColor: colors.surface[2] },
  gap: { width: 2, backgroundColor: colors.bg[1] }
})

export default ProbabilityBar
