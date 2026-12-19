import { IS_EXPO_GO, PREMIUM_PRODUCT_ID } from "./config"

/**
 * Тонкая обёртка над expo-iap. Модуль подгружается лениво и в try/catch:
 * в Expo Go (нет нативного модуля) или на iOS (подписка настроена только для Google Play)
 * методы возвращают понятный результат, а приложение не падает.
 */
let iap = null
let loadAttempted = false

function loadIap() {
  if (loadAttempted) return iap
  loadAttempted = true
  if (IS_EXPO_GO) return null
  try {
    iap = require("expo-iap")
  } catch (e) {
    console.warn("expo-iap недоступен:", e?.message)
    iap = null
  }
  return iap
}

export const isIapAvailable = () => !!loadIap()

let connected = false
let listeners = []

export async function connect() {
  const m = loadIap()
  if (!m) return false
  if (connected) return true
  try {
    await m.initConnection()
    connected = true
    return true
  } catch (e) {
    console.warn("IAP initConnection:", e?.message)
    return false
  }
}

export async function disconnect() {
  listeners.forEach((l) => l?.remove?.())
  listeners = []
  const m = loadIap()
  if (m && connected) {
    try {
      await m.endConnection()
    } catch {
      /* ignore */
    }
  }
  connected = false
}

/** Описание подписки для UI: { id, title, displayPrice, offerToken } или null */
export async function loadSubscription(productId = PREMIUM_PRODUCT_ID) {
  const m = loadIap()
  if (!m || !(await connect())) return null
  try {
    const products = await m.fetchProducts({ skus: [productId], type: "subs" })
    const p = Array.isArray(products) ? products[0] : null
    if (!p) return null
    const offers = p.subscriptionOffers || []
    // Предпочитаем базовый план без промо-оффера (у него нет offerId); иначе первое предложение.
    // Если в Play Console несколько базовых планов — выбор плана делается здесь.
    const offer = offers.find((o) => !o.id) || offers[0] || null
    return {
      id: p.id,
      title: p.title || p.nameAndroid || "Premium",
      description: p.description || "",
      displayPrice: offer?.displayPrice || p.displayPrice || "",
      offerToken: offer?.offerTokenAndroid || offer?.offerToken || null
    }
  } catch (e) {
    console.warn("IAP fetchProducts:", e?.message)
    return null
  }
}

/**
 * Подписывается на результат покупки. onPurchase(purchase) должен вернуть true, если сервер подтвердил покупку:
 * только тогда транзакция завершается (finishTransaction). Иначе Google вернёт покупку при следующем запуске
 * (getAvailablePurchases) и ничего не потеряется; без подтверждения Google сам вернёт деньги через 3 дня.
 */
export function listen({ onPurchase, onError }) {
  const m = loadIap()
  if (!m) return () => {}
  const u = m.purchaseUpdatedListener(async (purchase) => {
    try {
      const ok = await onPurchase(purchase)
      if (ok) await m.finishTransaction({ purchase, isConsumable: false })
    } catch (e) {
      onError?.(e)
    }
  })
  const er = m.purchaseErrorListener((err) => onError?.(err))
  listeners.push(u, er)
  return () => {
    u?.remove?.()
    er?.remove?.()
    listeners = listeners.filter((l) => l !== u && l !== er)
  }
}

export async function purchase({ productId = PREMIUM_PRODUCT_ID, offerToken, accountId }) {
  const m = loadIap()
  if (!m || !(await connect())) throw new Error("iap_unavailable")
  await m.requestPurchase({
    type: "subs",
    request: {
      google: {
        skus: [productId],
        subscriptionOffers: offerToken ? [{ sku: productId, offerToken }] : undefined,
        obfuscatedAccountId: accountId || undefined
      }
    }
  })
}

/** Покупки, которые Google знает на этом аккаунте: [{ productId, purchaseToken }] */
export async function getOwnedPurchases() {
  const m = loadIap()
  if (!m || !(await connect())) return []
  try {
    const list = await m.getAvailablePurchases()
    return (list || [])
      .filter((p) => p?.purchaseToken)
      .map((p) => ({ productId: p.productId, purchaseToken: p.purchaseToken, raw: p }))
  } catch (e) {
    console.warn("IAP getAvailablePurchases:", e?.message)
    return []
  }
}

export async function finish(rawPurchase) {
  const m = loadIap()
  if (!m) return
  try {
    await m.finishTransaction({ purchase: rawPurchase, isConsumable: false })
  } catch (e) {
    console.warn("IAP finishTransaction:", e?.message)
  }
}

export const isUserCancelled = (err) => err?.code === "user-cancelled"
