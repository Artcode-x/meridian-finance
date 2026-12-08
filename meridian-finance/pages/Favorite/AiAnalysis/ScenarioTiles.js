import { Ionicons } from "@expo/vector-icons"
import React from "react"
import { View, StyleSheet } from "react-native"
import { signedPct } from "./aiTheme"
import { PriceText, Text } from "../../../components/ui"
import { colors, goldAlpha, space } from "../../../theme"

const pctColor = (n) => (n > 0 ? "up" : n < 0 ? "down" : "secondary")

const Tile = ({ title, icon, color, price, pct, featured }) => (
  <View style={[styles.tile, featured && styles.tileFeatured]}>
    <View style={[styles.strip, { backgroundColor: color }]} />
    <View style={styles.tileBody}>
      <View style={styles.tileHead}>
        <Ionicons name={icon} size={12} color={color} />
        <Text variant='label' color={featured ? "gold" : "tertiary"} style={{ marginLeft: 4 }} numberOfLines={1}>
          {title}
        </Text>
      </View>
      <PriceText value={price} variant='bodyStrong' numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} />
      <Text variant='caption' color={pctColor(pct)} tabular>
        {signedPct(pct)}
      </Text>
    </View>
  </View>
)

/** Три сценария: осторожный (p10), базовый (медиана), оптимистичный (p90) — цена и изменение. */
const ScenarioTiles = ({ f }) => {
  const p = f?.price
  if (!p || !(p.low > 0) || !(p.high > 0)) return null
  return (
    <View>
      <View style={styles.row}>
        <Tile title='CAUTIOUS' icon='arrow-down' color={colors.down.fg} price={p.low} pct={f.rangePct?.low} />
        <Tile
          title='LIKELY'
          icon='locate'
          color={colors.gold[500]}
          price={p.median}
          pct={f.expectedChangePct}
          featured
        />
        <Tile title='OPTIMISTIC' icon='arrow-up' color={colors.up.fg} price={p.high} pct={f.rangePct?.high} />
      </View>
      <Text variant='small' color='tertiary' style={{ marginTop: space[2] }}>
        In 8 of 10 simulated outcomes the price lands between Cautious and Optimistic.
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space[2] },
  tile: {
    flex: 1,
    backgroundColor: colors.surface[1],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line.default
  },
  tileFeatured: { backgroundColor: goldAlpha(0.08), borderColor: colors.line.gold },
  strip: { height: 2 },
  tileBody: { padding: space[2] + 2 },
  tileHead: { flexDirection: "row", alignItems: "center", marginBottom: 6 }
})

export default ScenarioTiles
