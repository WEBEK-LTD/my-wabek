// A WhatsApp Channel (newsletter): followers, past updates, post a new one.
// GET /api/wa-groups/newsletters, POST /api/wa-groups/newsletters/:id/posts (plan: allow_wa_newsletters).
import React, { useCallback, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Platform, RefreshControl, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { C, F } from '@/lib/theme'
import { Avatar, Btn, Empty, IconBtn, Loader, T, useToast } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { cachedNewsletter, rememberNewsletter, type Newsletter } from '@/components/inbox/Groups'

export default function NewsletterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtRelative, fmtNumber, isRTL } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const r = useApi<{ channels: Newsletter[] }>('/api/wa-groups/newsletters')
  const n: Newsletter | null = r.data?.channels.find(c => c.id === id) || cachedNewsletter(String(id))
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const post = useCallback(async () => {
    const body = text.trim()
    if (!body || !n) return
    setBusy(true)
    try {
      await api(`/api/wa-groups/newsletters/${n.id}/posts`, { method: 'POST', body: { text: body } })
      setText('')
      toast(ti('ib_posted'))
      await r.silentReload()
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'not_channel_admin' ? ti('ib_not_channel_admin') : errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }, [text, n, r, ti, toast, errText])

  if (n) rememberNewsletter(n)
  const posts = n?.posts || []
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <IconBtn name="back" label={t('back')} size={40} onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))} />
        <Avatar name={n?.name || '—'} size={42} square />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={15.5} numberOfLines={1}>{n?.name || '—'}</T>
          <T size={12} color={C.muted}>{ti('ib_followers', { n: fmtNumber(n?.subscribers || 0) })}</T>
        </View>
      </View>
      {!n ? (r.error ? <GateView error={r.error} area={ti('ib_wa_channels')} onRetry={r.reload} /> : r.loading ? <Loader /> : <GateView error={new ApiError(404, 'not_found')} area={ti('ib_wa_channels')} />) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <FlatList
            data={posts}
            keyExtractor={p => p.id}
            contentContainerStyle={{ padding: 14, gap: 10, flexGrow: 1 }}
            refreshControl={<RefreshControl refreshing={r.refreshing} onRefresh={r.refresh} tintColor={C.teal} />}
            ListHeaderComponent={n.description ? <T size={13} color={C.muted} style={{ marginBottom: 4 }}>{n.description}</T> : undefined}
            ListEmptyComponent={<Empty icon="globe" title={ti('ib_no_posts')} />}
            renderItem={({ item }) => (
              <View style={{ padding: 14, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 6 }}>
                {item.text ? <T size={14} selectable>{item.text}</T> : null}
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <T size={11.5} color={C.muted} style={{ flex: 1 }}>{fmtRelative(item.created_at)}</T>
                  {item.status === 'failed' ? <T w="semibold" size={11.5} color={C.danger}>{ti('ib_post_failed')}</T> : null}
                </View>
              </View>
            )}
          />
          <SafeAreaView edges={['bottom']} style={{ padding: 12, gap: 8, backgroundColor: C.surface, borderTopWidth: 1, borderTopColor: C.line }}>
            <TextInput value={text} onChangeText={setText} placeholder={ti('ib_post_placeholder')} placeholderTextColor="#8AA0A2" multiline maxLength={4096} accessibilityLabel={ti('ib_post_placeholder')}
              style={[{ minHeight: 48, maxHeight: 140, borderRadius: 16, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 12, fontFamily: F.regular, fontSize: 15, color: C.ink }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
            <Btn title={ti('ib_post_update')} icon="send" variant="teal" size="md" loading={busy} disabled={!text.trim()} onPress={() => void post()} />
          </SafeAreaView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  )
}
