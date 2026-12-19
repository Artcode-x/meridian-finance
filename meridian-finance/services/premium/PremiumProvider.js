import AsyncStorage from "@react-native-async-storage/async-storage"
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { AppState } from "react-native"
import { PREMIUM_PRODUCT_ID, IS_EXPO_GO } from "./config"
import * as Iap from "./IapService"
import { PremiumApi, normalizeError } from "./PremiumApi"

const CACHE_KEY = "@premium_entitlements_cache"

const FREE = {
  premium: false,
  source: null,
  features: { aiAnalysis: false, indicators: [] },
  subscription: null,
  accessCode: null,
  dev: null,
  devModeAvailable: false,
  env: null
}

const PremiumContext = createContext(null)

/**
 * Источник истины — сервер (entitlements). Локальный кэш используется только чтобы не мигал UI на старте;
 * любые платные данные (индикаторы, AI) всё равно отдаёт только сервер.
 */
export function PremiumProvider({ children }) {
  const [entitlements, setEntitlements] = useState(FREE)
  const [loaded, setLoaded] = useState(false) // получили ответ сервера хотя бы раз
  const [serverError, setServerError] = useState(null)
  const [product, setProduct] = useState(null)
  const [busy, setBusy] = useState(null) // 'subscribe' | 'restore' | 'code' | 'dev' | 'refresh' | null
  const [message, setMessage] = useState(null) // { tone, text }
  const mounted = useRef(true)

  const apply = useCallback((e) => {
    if (!mounted.current || !e) return
    setEntitlements(e)
    setServerError(null)
    setLoaded(true)
    AsyncStorage.setItem(CACHE_KEY, JSON.stringify(e)).catch(() => {})
  }, [])

  const refresh = useCallback(async () => {
    try {
      apply(await PremiumApi.getStatus())
    } catch (e) {
      if (mounted.current) setServerError(normalizeError(e).message)
    }
  }, [apply])

  // Сверка покупок Google с сервером (после переустановки / на другом устройстве)
  const syncOwnedPurchases = useCallback(async () => {
    const owned = await Iap.getOwnedPurchases()
    if (!owned.length) return null
    const e = await PremiumApi.restore(owned.map(({ productId, purchaseToken }) => ({ productId, purchaseToken })))
    apply(e)
    for (const p of owned) if (e?.premium) await Iap.finish(p.raw)
    return e
  }, [apply])

  useEffect(() => {
    mounted.current = true
    ;(async () => {
      try {
        const cached = await AsyncStorage.getItem(CACHE_KEY)
        if (cached && mounted.current) {
          // Тестовый режим берём только из свежего ответа сервера, не из кэша
          setEntitlements({ ...FREE, ...JSON.parse(cached), dev: null, devModeAvailable: false })
        }
      } catch {
        /* ignore */
      }
      await refresh()
    })()

    let unlisten = () => {}
    if (Iap.isIapAvailable()) {
      unlisten = Iap.listen({
        onPurchase: async (purchase) => {
          if (purchase.purchaseState === "pending") {
            setMessage({ tone: "info", text: "Payment is pending. Premium will unlock once it completes." })
            return false
          }
          if (!purchase.purchaseToken) return false
          try {
            const e = await PremiumApi.verifyPurchase({
              productId: purchase.productId,
              purchaseToken: purchase.purchaseToken
            })
            apply(e)
            setMessage({ tone: "up", text: "Premium is active. Thank you!" })
            return !!e?.premium
          } catch (err) {
            // Транзакцию не завершаем: покупка вернётся при следующем запуске и будет проверена повторно
            setMessage({ tone: "down", text: normalizeError(err).message })
            return false
          } finally {
            if (mounted.current) setBusy(null)
          }
        },
        onError: (err) => {
          if (mounted.current) setBusy(null)
          if (!Iap.isUserCancelled(err)) {
            setMessage({ tone: "down", text: err?.message || "Purchase failed" })
          }
        }
      })
      // Подтягиваем незавершённые покупки (например, оплата прошла, а приложение закрылось до проверки)
      syncOwnedPurchases().catch(() => {})
      Iap.loadSubscription().then((p) => mounted.current && setProduct(p))
    }

    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") refresh()
    })
    return () => {
      mounted.current = false
      unlisten()
      sub.remove()
    }
  }, [apply, refresh, syncOwnedPurchases])

  const subscribe = useCallback(async () => {
    setMessage(null)
    if (!Iap.isIapAvailable()) {
      setMessage({
        tone: "info",
        text: IS_EXPO_GO
          ? "Purchases are not available in Expo Go. Use a development build, or the test button."
          : "Google Play billing is not available on this device."
      })
      return
    }
    setBusy("subscribe")
    try {
      const p = product || (await Iap.loadSubscription())
      if (!p) throw new Error("The subscription is not available right now. Try again later.")
      if (!product) setProduct(p)
      await Iap.purchase({ productId: PREMIUM_PRODUCT_ID, offerToken: p.offerToken })
      // Результат придёт в purchaseUpdatedListener; busy сбросится там
    } catch (e) {
      setBusy(null)
      if (!Iap.isUserCancelled(e)) setMessage({ tone: "down", text: e?.message || "Purchase failed" })
    }
  }, [product])

  const restore = useCallback(async () => {
    setMessage(null)
    setBusy("restore")
    try {
      let e = null
      if (Iap.isIapAvailable()) e = await syncOwnedPurchases()
      if (!e) e = await PremiumApi.restore([])
      apply(e)
      setMessage(
        e?.premium
          ? { tone: "up", text: "Subscription restored." }
          : { tone: "info", text: "No active subscription found for this Google account." }
      )
    } catch (err) {
      setMessage({ tone: "down", text: normalizeError(err).message })
    } finally {
      if (mounted.current) setBusy(null)
    }
  }, [apply, syncOwnedPurchases])

  const redeemCode = useCallback(
    async (code) => {
      const trimmed = String(code || "").trim()
      if (!trimmed) {
        setMessage({ tone: "down", text: "Enter an access code." })
        return false
      }
      setMessage(null)
      setBusy("code")
      try {
        const e = await PremiumApi.redeemCode(trimmed)
        apply(e)
        setMessage({ tone: "up", text: "Access code accepted. Premium is unlocked." })
        return !!e?.premium
      } catch (err) {
        const n = normalizeError(err)
        setMessage({
          tone: "down",
          text:
            n.code === "invalid_access_code"
              ? "This access code is not valid or has expired."
              : n.status === 429
                ? "Too many attempts. Please try again later."
                : n.message
        })
        return false
      } finally {
        if (mounted.current) setBusy(null)
      }
    },
    [apply]
  )

  const setDevFeatures = useCallback(
    async (enabled) => {
      setMessage(null)
      setBusy("dev")
      try {
        const e = enabled ? await PremiumApi.enableAllFeatures() : await PremiumApi.disableAllFeatures()
        apply(e)
        setMessage({ tone: "up", text: enabled ? "Test mode: all features enabled." : "Test mode disabled." })
      } catch (err) {
        const n = normalizeError(err)
        setMessage({ tone: "down", text: n.status === 403 ? "Test mode is not available on this server." : n.message })
      } finally {
        if (mounted.current) setBusy(null)
      }
    },
    [apply]
  )

  // Вызывается экранами при 402: сервер сказал «подписки нет» — синхронизируем UI.
  const handleSubscriptionRequired = useCallback(() => refresh(), [refresh])

  const value = useMemo(
    () => ({
      entitlements,
      isPremium: !!entitlements.premium,
      canUseAi: !!entitlements.features?.aiAnalysis,
      allowedIndicators: entitlements.features?.indicators || [],
      loaded,
      serverError,
      product,
      busy,
      message,
      clearMessage: () => setMessage(null),
      iapAvailable: Iap.isIapAvailable(),
      refresh,
      subscribe,
      restore,
      redeemCode,
      enableDevFeatures: () => setDevFeatures(true),
      disableDevFeatures: () => setDevFeatures(false),
      handleSubscriptionRequired
    }),
    [entitlements, loaded, serverError, product, busy, message, refresh, subscribe, restore, redeemCode, setDevFeatures, handleSubscriptionRequired]
  )

  return <PremiumContext.Provider value={value}>{children}</PremiumContext.Provider>
}

export function usePremium() {
  const ctx = useContext(PremiumContext)
  if (!ctx) throw new Error("usePremium must be used inside <PremiumProvider>")
  return ctx
}
