import Constants from "expo-constants"

// Базовый URL премиум-API (nginx проксирует /api/auth, /api/subscription, /api/indicators, /api/portfolio, /api/dev).
// Для staging: EXPO_PUBLIC_PREMIUM_API_URL=https://staging.example.com/api  (задаётся при сборке / в .env)
export const PREMIUM_API_URL = (process.env.EXPO_PUBLIC_PREMIUM_API_URL || "https://meridian-finance.ru/api").replace(
  /\/+$/,
  ""
)

// ID подписки (Product ID) из Play Console. Должен совпадать с GOOGLE_PLAY_PRODUCT_IDS на сервере.
export const PREMIUM_PRODUCT_ID = process.env.EXPO_PUBLIC_PREMIUM_PRODUCT_ID || "meridian_premium"

// Опциональный ключ тестировщиков (см. DEV_ACCESS_KEY на сервере). Только для dev/staging сборок.
export const DEV_ACCESS_KEY = process.env.EXPO_PUBLIC_DEV_ACCESS_KEY || ""

// Expo Go не содержит нативный модуль биллинга: покупки доступны только в dev build / release.
export const IS_EXPO_GO = Constants.executionEnvironment === "storeClient"

export const REQUEST_TIMEOUT_MS = 15000
export const AI_TIMEOUT_MS = 40000
