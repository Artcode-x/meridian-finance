import { useNavigation } from "@react-navigation/native"
import React, { useCallback, useEffect, useRef, useState } from "react"
import { View, ScrollView, StyleSheet } from "react-native"
import { useSelector } from "react-redux"
import CoinCard from "./CoinCard"
import PortfolioHero from "./PortfolioHero"
import { Sheet, Surface, Text, Button, EmptyState, Skeleton } from "../../../components/ui"
import { PremiumApi, isSubscriptionRequired, normalizeError } from "../../../services/premium/PremiumApi"
import { usePremium } from "../../../services/premium/PremiumProvider"
import { userAssetsSelector } from "../../../store/toolkitSelectors"
import { space } from "../../../theme"

const MAX_COINS = 10 // синхронизировано с AI_MAX_COINS на сервере (сервер всё равно проверяет)

const WARNING_TEXT = {
  llm_unavailable_template_used: "Text explanations are generated from a template right now.",
  limited_data_for_some_coins: "Limited data for some coins: lower accuracy.",
  no_data_for_some_coins: "No market data for some coins.",
  market_data_unavailable: "Market data is temporarily unavailable."
}

// Заглушка на время загрузки: повторяет раскладку готового экрана
const LoadingSkeleton = ({ count }) => (
  <View>
    <Surface variant='goldCase' radius='lg' style={{ marginBottom: space[3] }}>
      <View style={{ padding: space[4] }}>
        <Skeleton width={120} height={12} />
        <Skeleton width={200} height={34} style={{ marginTop: space[3] }} />
        <Skeleton height={8} style={{ marginTop: space[4] }} />
        <View style={{ flexDirection: "row", gap: space[2], marginTop: space[4] }}>
          <Skeleton height={44} style={{ flex: 1 }} />
          <Skeleton height={44} style={{ flex: 1 }} />
          <Skeleton height={44} style={{ flex: 1 }} />
        </View>
      </View>
    </Surface>
    {Array.from({ length: Math.min(count, 2) }).map((_, i) => (
      <Surface key={i} level={1} radius='lg' style={{ marginBottom: space[3] }}>
        <View style={{ padding: space[4] }}>
          <Skeleton width={90} height={22} />
          <Skeleton height={56} style={{ marginTop: space[3] }} />
          <Skeleton height={150} style={{ marginTop: space[3] }} />
        </View>
      </Surface>
    ))}
    <Text variant='caption' color='tertiary' align='center'>
      Analyzing {count} coin{count === 1 ? "" : "s"}…
    </Text>
  </View>
)

/**
 * AI-аналитика избранного. Доступ проверяет СЕРВЕР (402 → paywall). Экран лишь отражает статус.
 * coins — монеты избранного (redux coinItem).
 */
const Body = ({ coins, onClose }) => {
  const navigation = useNavigation()
  const { canUseAi, handleSubscriptionRequired, loaded } = usePremium()
  const [state, setState] = useState({ loading: true, error: null, data: null, locked: false })
  const reqId = useRef(0)
  const userAssets = useSelector(userAssetsSelector)

  // Запрос; setState вызывается только после await (не синхронно в эффекте)
  const load = useCallback(async () => {
    const my = ++reqId.current
    try {
      const payload = coins.slice(0, MAX_COINS).map((c) => {
        // value нужен серверу только для долей портфеля (концентрация, взвешенный риск); он не сохраняется
        const value = (Number(userAssets?.[c.id]) || 0) * (Number(c.current_price) || 0)
        return {
          id: c.id,
          symbol: String(c.symbol || "").toUpperCase(),
          prices: c.sparkline_in_7d?.price?.slice(-168),
          ...(value > 0 && { value })
        }
      })
      const data = await PremiumApi.aiAnalysis({ coins: payload, lang: "en" })
      if (my === reqId.current) setState({ loading: false, error: null, data, locked: false })
    } catch (e) {
      if (my !== reqId.current) return
      if (isSubscriptionRequired(e)) {
        handleSubscriptionRequired()
        setState({ loading: false, error: null, data: null, locked: true })
      } else {
        const n = normalizeError(e)
        const text =
          n.status === 429
            ? "Too many requests. Please try again a bit later."
            : n.code === "ai_unavailable"
              ? "AI analysis is temporarily unavailable. Please try again later."
              : n.message
        setState({ loading: false, error: text, data: null, locked: false })
      }
    }
  }, [coins, userAssets, handleSubscriptionRequired])

  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }))
    load()
  }, [load])

  // Автозапуск при открытии, если сервер сообщил о доступе (иначе покажем paywall)
  useEffect(() => {
    const ref = reqId
    // load() обновляет state только после await (fetch-on-mount)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canUseAi) load()
    return () => {
      ref.current++ // отбрасываем устаревший ответ
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUseAi])

  const locked = state.locked || (loaded && !canUseAi)
  const { data } = state

  if (locked) {
    return (
      <EmptyState
        icon='sparkles-outline'
        eyebrow='Premium'
        title='AI analysis is a Premium feature'
        body='Subscribe to get an approximate 24h and 7d outlook for every coin in your portfolio.'
        action={{
          label: "See Premium",
          icon: "sparkles",
          onPress: () => {
            onClose()
            navigation.navigate("Account")
          }
        }}
      />
    )
  }

  return (
    <ScrollView contentContainerStyle={{ padding: space[4], paddingBottom: space[8] }}>
        {state.loading && <LoadingSkeleton count={Math.min(coins.length, MAX_COINS)} />}

        {!!state.error && !state.loading && (
          <View style={styles.center}>
            <Text variant='body' color='down' align='center'>
              {state.error}
            </Text>
            <Button title='Try again' variant='outline' icon='refresh' onPress={run} style={{ marginTop: space[3] }} />
          </View>
        )}

        {data && !state.loading && (
          <>
            {data.status === "unavailable" ? (
              <View style={styles.center}>
                <Text variant='body' color='warning' align='center'>
                  {WARNING_TEXT.market_data_unavailable}
                </Text>
                <Button title='Try again' variant='outline' icon='refresh' onPress={run} style={{ marginTop: space[3] }} />
              </View>
            ) : (
              <>
                <PortfolioHero data={data} />
                {data.items.map((item) => (
                  <CoinCard key={item.id || item.symbol} item={item} />
                ))}
                {data.warnings?.map((w) => (
                  <Text key={w} variant='small' color='warning' style={{ marginTop: space[2] }}>
                    {WARNING_TEXT[w] || w}
                  </Text>
                ))}
                {coins.length > MAX_COINS && (
                  <Text variant='small' color='tertiary' style={{ marginTop: space[2] }}>
                    Only the first {MAX_COINS} coins are analyzed.
                  </Text>
                )}
                <Text variant='small' color='tertiary' style={{ marginTop: space[3] }}>
                  {data.disclaimer}
                </Text>
                <Button
                  title='Refresh analysis'
                  variant='ghost'
                  icon='refresh'
                  fullWidth
                  onPress={run}
                  style={{ marginTop: space[3] }}
                />
              </>
            )}
          </>
        )}
    </ScrollView>
  )
}

/**
 * AI-аналитика избранного. Доступ проверяет СЕРВЕР (402 → paywall). Экран лишь отражает статус.
 * Body монтируется только при открытом Sheet, поэтому каждый показ — свежий запрос.
 */
const AiAnalysisSheet = ({ visible, onClose, coins }) => (
  <Sheet visible={visible} onClose={onClose} snapHeight='full' title='AI analysis' subtitle='Approximate outlook for your favorites'>
    {visible ? <Body coins={coins} onClose={onClose} /> : null}
  </Sheet>
)

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingVertical: space[8] },
})

export default AiAnalysisSheet
