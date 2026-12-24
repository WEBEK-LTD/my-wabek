import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import type { StorePlan } from '@/lib/store-products'
import { Redirect } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { API_URL } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, ErrorView, Loader, Screen, Segmented, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { buy, iapSupported, listen, loadOffers, manage, restore, storePlatform, trialEligible, type StoreOffer } from '@/lib/iap'

type Status = {
  product_ids: string[]
  is_owner: boolean
  account_token: string | null
  source: 'apple' | 'web' | 'other' | 'none'
  /** Where the live plan is billed (server ≥ 1.2). */
  billing_source?: 'apple' | 'google' | 'web' | 'manual' | 'wix' | 'none'
  status: string | null
  cycle: 'monthly' | 'yearly' | null
  renews: boolean
  expires_at: string | null
  plan: { id: string; name: string; code?: string | null } | null
  plans: { key: 'starter' | 'pro' | 'business'; name: string; max_messages_month: number; max_instances: number; max_team_members: number }[]
  android?: { configured: boolean; account_id: string | null; current_product_id: string | null; manage_url: string }
}
type Cycle = 'monthly' | 'yearly'
const ORDER = ['starter', 'pro', 'business'] as const

/** In-app purchase only exists on phones; elsewhere this page is the plan comparison. */
export default function Plans() {
  return iapSupported ? <StorePlans /> : <Redirect href="/setup/plans" />
}

function StorePlans() {
  const { t, fmtDate, fmtNumber } = useI18n()
  const { refreshMe } = useAuth()
  const toast = useToast()
  const errText = useErrorText()
  const q = useApi<Status>('/api/mobile/iap/status')
  const [cycle, setCycle] = useState<Cycle>('monthly')
  const [products, setProducts] = useState<StoreOffer[] | null>(null)
  const [eligible, setEligible] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [storeError, setStoreError] = useState<string | null>(null)

  const [tries, setTries] = useState(0)

  const s = q.data
  useEffect(() => {
    if (!iapSupported || !s) return
    setStoreError(null)
    setProducts(null)
    loadOffers(s.product_ids || [])
      .then(async list => {
        setProducts(list)
        setEligible(await trialEligible(list[0]?.groupId || null))
      })
      .catch(e => setStoreError(e instanceof Error ? e.message : t('error_generic')))
  }, [s?.product_ids?.join(','), !!s, t, tries])

  useEffect(() => {
    if (!iapSupported) return
    return listen(
      r => { setBusy(null); toast(r === 'pending' ? t('iap_pending') : t('iap_done')); q.reload(); void refreshMe() },
      msg => { setBusy(null); if (msg) toast(msg, 'error') },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const offerFor = (key: string) => (products || []).find(o => o.plan === key && o.cycle === cycle)
  const currentKey = s?.plan ? s.plan.code || s.plan.name.toLowerCase() : null
  const android = storePlatform === 'android'
  // Where the live plan is billed; older servers only send `source`.
  const billing = s?.billing_source || (s?.source === 'apple' ? 'apple' : s?.source === 'web' ? 'web' : s?.source === 'other' ? 'manual' : 'none')
  const mineHere = android ? billing === 'google' : billing === 'apple'
  // Buying here is blocked while the plan is billed anywhere else (no double billing).
  const blocked = billing !== 'none' && !mineHere
  const blockedText = billing === 'apple' ? t('iap_managed_apple') : billing === 'google' ? t('iap_managed_google')
    : billing === 'wix' ? t('iap_managed_wix') : billing === 'web' ? t('iap_billed_on_web') : t('iap_managed_support')
  const notReady = android && s?.android?.configured === false

  const onBuy = async (key: string) => {
    const offer = offerFor(key)
    if (!offer || !s) return
    setBusy(offer.sku + offer.cycle)
    try {
      const current = android && billing === 'google' && currentKey && s.android?.current_product_id
        ? { plan: currentKey as StorePlan, sku: s.android.current_product_id } : null
      await buy(offer, { accountToken: s.account_token, accountId: s.android?.account_id || null }, current)
    } catch (e) {
      setBusy(null)
      toast(errText(e), 'error')
    }
  }
  const onRestore = async () => {
    setBusy('restore')
    try {
      const n = await restore(s?.product_ids || [])
      toast(n ? t('iap_restored') : android ? t('iap_nothing_to_restore_android') : t('iap_nothing_to_restore'))
      q.reload()
      void refreshMe()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const open = (path: string) => () => void WebBrowser.openBrowserAsync(`${API_URL}${path}`)

  const limit = (n: number) => (n < 0 || n >= 1000000 ? t('iap_unlimited') : fmtNumber(n))

  return (
    <Screen>
      <TopBar title={t('iap_title')} />
      {q.loading ? <Loader /> : q.error || !s ? <ErrorView message={errText(q.error)} onRetry={q.reload} /> : (
        <ScrollView contentContainerStyle={{ padding: 18, gap: 14, paddingBottom: 40 }}>
          <View style={{ gap: 6 }}>
            <T w="bold" size={22}>{t('iap_headline')}</T>
            <T size={14} color={C.muted}>{android ? t('iap_sub_android') : t('iap_sub')}</T>
          </View>

          {s.plan ? (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Badge label={s.plan.name} tone="brand" />
                <T size={13} color={C.muted} style={{ flex: 1 }}>
                  {s.status === 'trialing' ? t('iap_in_trial', { date: fmtDate(s.expires_at) }) : s.expires_at ? (s.renews ? t('renews_on', { date: fmtDate(s.expires_at) }) : t('iap_ends_on', { date: fmtDate(s.expires_at) })) : ''}
                </T>
              </View>
              {mineHere ? (
                <Btn title={t('iap_manage')} variant="ghost" size="sm" icon="refresh" onPress={() => void manage(s.android?.current_product_id)} style={{ marginTop: 10 }} />
              ) : blocked ? (
                <T size={12.5} color={C.muted} style={{ marginTop: 8 }}>{blockedText}</T>
              ) : null}
            </Card>
          ) : null}

          {!s.is_owner ? (
            <Card><T size={14} color={C.muted}>{t('iap_owner_only')}</T></Card>
          ) : (
            <>
              <Segmented items={[{ key: 'monthly', label: t('iap_monthly') }, { key: 'yearly', label: t('iap_yearly') }]} value={cycle} onChange={setCycle} />
              {blocked && !s.plan ? <Card><T size={13.5} color={C.muted}>{blockedText}</T></Card> : null}
              {notReady ? <Card><T size={13.5} color={C.muted}>{t('iap_not_ready')}</T></Card> : null}
              {storeError || (products && !products.length && !notReady) ? (
                <Card style={{ gap: 10 }}>
                  <T size={13.5} color={storeError ? C.danger : C.muted}>{storeError || t('iap_no_offers')}</T>
                  <Btn title={t('retry')} icon="refresh" variant="outline" size="sm" onPress={() => setTries(n => n + 1)} />
                </Card>
              ) : null}
              {products === null && !storeError ? <Loader /> : null}
              {ORDER.map(key => {
                const meta = s.plans.find(p => p.key === key)
                const product = offerFor(key)
                if (!meta || !product) return null
                const current = currentKey === key && mineHere && s.cycle === cycle
                const switching = mineHere && !!currentKey && !current
                return (
                  <Card key={key} style={key === 'pro' ? { borderColor: C.teal, borderWidth: 1.5 } : undefined}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <T w="bold" size={18} style={{ flex: 1 }}>{meta.name}</T>
                      {key === 'pro' ? <Badge label={t('iap_popular')} tone="brand" /> : null}
                    </View>
                    <T w="bold" size={24} style={{ marginTop: 6 }}>{product.displayPrice}<T size={14} color={C.muted}>{cycle === 'monthly' ? t('iap_per_month') : t('iap_per_year')}</T></T>
                    {product.freeTrial && eligible ? <T w="semibold" size={13} color={C.chipInk} style={{ marginTop: 2 }}>{t('iap_trial_badge')}</T> : null}
                    <View style={{ marginTop: 10, gap: 6 }}>
                      {[
                        t('iap_f_messages', { n: limit(meta.max_messages_month) }),
                        t('iap_f_numbers', { n: limit(meta.max_instances) }),
                        t('iap_f_team', { n: limit(meta.max_team_members) }),
                      ].map(line => (
                        <View key={line} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Icon name="check" size={15} color={C.teal} /><T size={13.5}>{line}</T>
                        </View>
                      ))}
                    </View>
                    <Btn
                      title={current ? t('iap_current') : switching ? t('iap_switch') : product.freeTrial && eligible ? t('iap_start_trial') : t('iap_subscribe')}
                      variant={key === 'pro' ? 'brand' : 'teal'}
                      size="md"
                      disabled={current || blocked || notReady || !!busy}
                      loading={busy === product.sku + product.cycle}
                      onPress={() => void onBuy(key)}
                      style={{ marginTop: 14 }}
                    />
                  </Card>
                )
              })}
              <Pressable accessibilityRole="button" onPress={() => void onRestore()} disabled={!!busy} style={{ alignSelf: 'center', padding: 10 }}>
                <T w="semibold" size={14} color={C.chipInk}>{busy === 'restore' ? t('loading') : t('iap_restore')}</T>
              </Pressable>
            </>
          )}

          {/* Required subscription disclosure (App Store guideline 3.1.2 / Google Play subscriptions policy). */}
          <T size={11.5} color={C.muted} style={{ lineHeight: 17 }}>{android ? t('iap_legal_android') : t('iap_legal')}</T>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 18 }}>
            <Pressable accessibilityRole="link" onPress={open('/terms')}><T size={12.5} color={C.chipInk}>{t('iap_eula')}</T></Pressable>
            <Pressable accessibilityRole="link" onPress={open('/privacy')}><T size={12.5} color={C.chipInk}>{t('privacy')}</T></Pressable>
          </View>
        </ScrollView>
      )}
    </Screen>
  )
}
