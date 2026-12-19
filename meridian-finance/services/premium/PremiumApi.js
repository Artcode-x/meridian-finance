import AsyncStorage from "@react-native-async-storage/async-storage"
import axios from "axios"
import { AI_TIMEOUT_MS, DEV_ACCESS_KEY, PREMIUM_API_URL, REQUEST_TIMEOUT_MS } from "./config"

const KEY_INSTALL_ID = "@premium_install_id"
const KEY_TOKEN = "@premium_token"

const client = axios.create({ baseURL: PREMIUM_API_URL, timeout: REQUEST_TIMEOUT_MS })

// ── Идентификатор установки и токен ───────────────────────────────────────────

function randomId(len = 40) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
  const out = []
  const c = globalThis.crypto
  if (c && typeof c.getRandomValues === "function") {
    const bytes = new Uint8Array(len)
    c.getRandomValues(bytes)
    for (let i = 0; i < len; i++) out.push(alphabet[bytes[i] % alphabet.length])
  } else {
    for (let i = 0; i < len; i++) out.push(alphabet[Math.floor(Math.random() * alphabet.length)])
  }
  return out.join("")
}

async function getInstallId() {
  let id = await AsyncStorage.getItem(KEY_INSTALL_ID)
  if (!id) {
    id = `i_${randomId(40)}`
    await AsyncStorage.setItem(KEY_INSTALL_ID, id)
  }
  return id
}

let tokenCache = null
let authPromise = null

async function authenticate() {
  if (!authPromise) {
    authPromise = (async () => {
      const installId = await getInstallId()
      const r = await client.post("/auth/anonymous", { installId })
      tokenCache = r.data.token
      await AsyncStorage.setItem(KEY_TOKEN, tokenCache)
      return tokenCache
    })().finally(() => {
      authPromise = null
    })
  }
  return authPromise
}

async function getToken() {
  if (tokenCache) return tokenCache
  const stored = await AsyncStorage.getItem(KEY_TOKEN)
  if (stored) {
    tokenCache = stored
    return stored
  }
  return authenticate()
}

// Запрос с авторизацией; при 401 (токен истёк / сервер сменил секрет / сменилось окружение) — повторная авторизация.
async function authed(config, retry = true) {
  const token = await getToken()
  try {
    return await client.request({
      ...config,
      headers: { ...(config.headers || {}), Authorization: `Bearer ${token}` }
    })
  } catch (e) {
    if (retry && e?.response?.status === 401) {
      tokenCache = null
      await AsyncStorage.removeItem(KEY_TOKEN)
      await authenticate()
      return authed(config, false)
    }
    throw e
  }
}

/** Приводит ошибку axios к { status, code, message, data }. */
export function normalizeError(e) {
  const status = e?.response?.status || 0
  const data = e?.response?.data || null
  return {
    status,
    code: data?.error || (status === 0 ? "network_error" : "http_error"),
    message: data?.message || e?.message || "Request failed",
    data
  }
}

export const isSubscriptionRequired = (e) => normalizeError(e).code === "subscription_required"

// ── Эндпоинты ────────────────────────────────────────────────────────────────

export const PremiumApi = {
  async getStatus() {
    const r = await authed({ method: "get", url: "/subscription/status" })
    return r.data.entitlements
  },
  async verifyPurchase({ productId, purchaseToken }) {
    const r = await authed({ method: "post", url: "/subscription/verify", data: { productId, purchaseToken } })
    return r.data.entitlements
  },
  async restore(purchases) {
    const r = await authed({ method: "post", url: "/subscription/restore", data: { purchases } })
    return r.data.entitlements
  },
  /** Premium по коду доступа (для проверяющих Google Play / тестировщиков). Код проверяется только на сервере. */
  async redeemCode(code) {
    const r = await authed({ method: "post", url: "/subscription/redeem-code", data: { code } })
    return r.data.entitlements
  },
  async enableAllFeatures() {
    const headers = DEV_ACCESS_KEY ? { "x-dev-key": DEV_ACCESS_KEY } : {}
    const r = await authed({ method: "post", url: "/dev/enable-all-features", headers })
    return r.data.entitlements
  },
  async disableAllFeatures() {
    const headers = DEV_ACCESS_KEY ? { "x-dev-key": DEV_ACCESS_KEY } : {}
    const r = await authed({ method: "post", url: "/dev/disable-all-features", headers })
    return r.data.entitlements
  },
  /** candles: [{ time, open, high, low, close, volume }] */
  async computeIndicators({ indicators, candles, params }) {
    const r = await authed({ method: "post", url: "/indicators/compute", data: { indicators, candles, params } })
    return r.data
  },
  async aiAnalysis({ coins, lang = "en", horizons }) {
    const r = await authed({
      method: "post",
      url: "/portfolio/ai-analysis",
      data: { coins, lang, horizons },
      timeout: AI_TIMEOUT_MS
    })
    return r.data
  }
}

export default PremiumApi
