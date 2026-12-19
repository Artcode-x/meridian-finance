import { Ionicons } from "@expo/vector-icons"
import React, { useState } from "react"
import { View, StyleSheet, Linking, TextInput, Keyboard } from "react-native"
import { Screen, ScreenHeader, Surface, Text, Button, Badge, SectionHeader, Divider } from "../../components/ui"
import { PREMIUM_PRODUCT_ID, IS_EXPO_GO } from "../../services/premium/config"
import { usePremium } from "../../services/premium/PremiumProvider"
import { colors, space, goldAlpha } from "../../theme"

const PLAY_PACKAGE = "com.meridian.finance" // должен совпадать с android.package в app.json

const PERKS = [
  { icon: "sparkles-outline", title: "AI analysis of your favorites", text: "Approximate 24h and 7d outlook with probability ranges." },
  {
    icon: "analytics-outline",
    title: "Advanced chart indicators",
    text: "NW bands, TREND, FLOW and SCALP signals, calculated on our servers."
  }
]

const STATUS_LABEL = {
  active: "Active",
  canceled: "Canceled (active until the end of the period)",
  grace: "Payment issue (grace period)",
  on_hold: "On hold (payment failed)",
  paused: "Paused",
  expired: "Expired",
  pending: "Payment pending"
}

const fmtDate = (iso) => {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
}

const InfoRow = ({ label, value, last }) => (
  <View>
    <View style={styles.infoRow}>
      <Text variant='caption' color='tertiary'>
        {label}
      </Text>
      <Text variant='bodyStrong' style={{ flexShrink: 1, textAlign: "right" }}>
        {value}
      </Text>
    </View>
    {!last && <Divider />}
  </View>
)

const Account = () => {
  const p = usePremium()
  const e = p.entitlements
  const sub = e.subscription

  const manage = () =>
    Linking.openURL(
      `https://play.google.com/store/account/subscriptions?sku=${PREMIUM_PRODUCT_ID}&package=${PLAY_PACKAGE}`
    ).catch(() => {})

  const [codeOpen, setCodeOpen] = useState(false)
  const [code, setCode] = useState("")

  const submitCode = async () => {
    Keyboard.dismiss()
    const ok = await p.redeemCode(code)
    if (ok) {
      setCode("")
      setCodeOpen(false)
    }
  }

  const sourceLabel =
    e.source === "dev"
      ? "Test mode"
      : e.source === "code"
        ? "Access code"
        : e.source === "subscription"
          ? "Subscription"
          : "Free"

  return (
    <Screen scroll keyboardShouldPersistTaps='handled' contentStyle={{ paddingBottom: space[8] }}>
      <ScreenHeader back large eyebrow='Account' title='Premium' subtitle='Your plan and subscription' />

      {/* Plan */}
      <View style={styles.section}>
        <Surface variant={p.isPremium ? "goldCase" : undefined} level={1} radius='xl'>
          <View style={styles.plan}>
            <View style={{ flex: 1 }}>
              <Text variant='label' color='gold'>
                Current plan
              </Text>
              <Text variant='h1' style={{ marginTop: 2 }}>
                {p.isPremium ? "Premium" : "Free"}
              </Text>
              <Text variant='caption' color='secondary' style={{ marginTop: 2 }}>
                {p.isPremium ? `Source: ${sourceLabel}` : "Subscribe to unlock AI analysis and advanced indicators."}
              </Text>
            </View>
            <Badge
              label={p.isPremium ? "ACTIVE" : "FREE"}
              tone={p.isPremium ? "up" : "neutral"}
              icon={p.isPremium ? "checkmark-circle" : "lock-closed"}
              size='md'
            />
          </View>
        </Surface>
      </View>

      {/* Details */}
      {(sub || e.dev || e.accessCode) && (
        <View style={styles.section}>
          <SectionHeader title='Subscription' />
          <Surface level={1} radius='lg'>
            {sub && (
              <>
                <InfoRow label='Status' value={STATUS_LABEL[sub.status] || sub.status} />
                <InfoRow
                  label={sub.willRenew ? "Renews on" : "Active until"}
                  value={fmtDate(sub.expiryTime)}
                />
                <InfoRow
                  label='Auto-renewal'
                  value={sub.willRenew ? "On" : "Off"}
                  last={!sub.isTestPurchase && !e.dev && !e.accessCode}
                />
                {sub.isTestPurchase && <InfoRow label='Purchase type' value='Test purchase' last={!e.dev && !e.accessCode} />}
              </>
            )}
            {e.accessCode && <InfoRow label='Access code valid until' value={fmtDate(e.accessCode.expiresAt)} last={!e.dev} />}
            {e.dev && <InfoRow label='Test mode until' value={fmtDate(e.dev.expiresAt)} last />}
          </Surface>
        </View>
      )}

      {/* Perks */}
      <View style={styles.section}>
        <SectionHeader title='What Premium includes' />
        <Surface level={1} radius='lg'>
          {PERKS.map((item, i) => (
            <View key={item.title}>
              <View style={styles.perk}>
                <View style={styles.perkIcon}>
                  <Ionicons name={item.icon} size={17} color={colors.gold[400]} />
                </View>
                <View style={{ flex: 1, marginLeft: space[3] }}>
                  <Text variant='bodyStrong'>{item.title}</Text>
                  <Text variant='caption' color='secondary' style={{ marginTop: 2 }}>
                    {item.text}
                  </Text>
                </View>
              </View>
              {i < PERKS.length - 1 && <Divider style={{ marginLeft: 64 }} />}
            </View>
          ))}
        </Surface>
      </View>

      {/* Actions */}
      <View style={styles.section}>
        {!p.isPremium && (
          <Button
            title={p.product?.displayPrice ? `Subscribe · ${p.product.displayPrice}` : "Subscribe"}
            icon='sparkles'
            size='lg'
            fullWidth
            loading={p.busy === "subscribe"}
            onPress={p.subscribe}
          />
        )}
        {e.source === "subscription" && (
          <Button
            title='Manage subscription in Google Play'
            variant='outline'
            icon='open-outline'
            fullWidth
            onPress={manage}
            style={{ marginTop: space[2] }}
          />
        )}
        <Button
          title='Restore purchases'
          variant='ghost'
          icon='refresh'
          fullWidth
          loading={p.busy === "restore"}
          onPress={p.restore}
          style={{ marginTop: space[2] }}
        />
        {e.source !== "subscription" && (
          <View style={{ marginTop: space[2] }}>
            {!codeOpen ? (
              <Button
                title='Have an access code?'
                variant='ghost'
                icon='key-outline'
                fullWidth
                onPress={() => setCodeOpen(true)}
              />
            ) : (
              <Surface level={1} radius='lg'>
                <View style={{ padding: space[4] }}>
                  <Text variant='caption' color='secondary'>
                    Enter the access code you were given to unlock Premium for a limited time. No payment is required.
                  </Text>
                  <TextInput
                    value={code}
                    onChangeText={setCode}
                    placeholder='XXXX-XXXX-XXXX-XXXX'
                    placeholderTextColor={colors.text.tertiary}
                    autoCapitalize='characters'
                    autoCorrect={false}
                    autoComplete='off'
                    spellCheck={false}
                    maxLength={64}
                    returnKeyType='done'
                    onSubmitEditing={submitCode}
                    editable={p.busy !== "code"}
                    accessibilityLabel='Access code'
                    style={styles.codeInput}
                  />
                  <Button
                    title='Redeem code'
                    icon='key'
                    fullWidth
                    loading={p.busy === "code"}
                    disabled={!code.trim()}
                    onPress={submitCode}
                    style={{ marginTop: space[3] }}
                  />
                  <Button
                    title='Cancel'
                    variant='ghost'
                    size='sm'
                    fullWidth
                    onPress={() => {
                      setCode("")
                      setCodeOpen(false)
                    }}
                    style={{ marginTop: space[1] }}
                  />
                </View>
              </Surface>
            )}
          </View>
        )}
        {p.message && (
          <Text variant='caption' color={p.message.tone} align='center' style={{ marginTop: space[3] }}>
            {p.message.text}
          </Text>
        )}
        {p.serverError && !p.loaded && (
          <Text variant='caption' color='warning' align='center' style={{ marginTop: space[3] }}>
            Could not reach the server: {p.serverError}
          </Text>
        )}
        {!p.iapAvailable && (
          <Text variant='small' color='tertiary' align='center' style={{ marginTop: space[3] }}>
            {IS_EXPO_GO
              ? "Google Play billing is unavailable in Expo Go."
              : "Google Play billing is unavailable on this device."}
          </Text>
        )}
      </View>

      {/* Test mode: показывается ТОЛЬКО если сервер явно разрешил (non-production + DEV_MODE_ENABLED) */}
      {e.devModeAvailable && (
        <View style={styles.section}>
          <SectionHeader title='Developer test mode' />
          <Surface level={1} radius='lg'>
            <View style={{ padding: space[4] }}>
              <Text variant='caption' color='secondary'>
                This server is not production. You can unlock Premium, AI analysis and all indicators without paying.
                Available only for testing (Expo Go).
              </Text>
              <Button
                title={e.dev ? "Disable test mode" : "Enable all features (test)"}
                variant={e.dev ? "outline" : "gold"}
                icon='flask-outline'
                fullWidth
                loading={p.busy === "dev"}
                onPress={e.dev ? p.disableDevFeatures : p.enableDevFeatures}
                style={{ marginTop: space[3] }}
              />
              <Text variant='small' color='tertiary' align='center' style={{ marginTop: space[2] }}>
                Server env: {e.env}
              </Text>
            </View>
          </Surface>
        </View>
      )}

      <Text variant='small' color='tertiary' align='center' style={{ paddingHorizontal: space[4] }}>
        Subscriptions renew automatically until canceled in Google Play. AI output is an approximate statistical
        estimate, not financial advice.
      </Text>
    </Screen>
  )
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: space[4], marginBottom: space[4] },
  plan: { flexDirection: "row", alignItems: "center", padding: space[4] },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: space[3],
    paddingHorizontal: space[4]
  },
  codeInput: {
    marginTop: space[3],
    height: 48,
    paddingHorizontal: space[4],
    color: colors.text.primary,
    backgroundColor: colors.bg[3],
    borderWidth: 1,
    borderColor: colors.line.default,
    fontSize: 16,
    letterSpacing: 1
  },
  perk: { flexDirection: "row", alignItems: "center", paddingVertical: space[3], paddingHorizontal: space[4] },
  perkIcon: {
    width: 36,
    height: 36,
    backgroundColor: goldAlpha(0.12),
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: goldAlpha(0.3)
  }
})

export default Account
