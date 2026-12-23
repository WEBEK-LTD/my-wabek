import React, { useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useMoney } from '@/lib/money'
import { useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { phoneDigits, quoteLines } from '@/lib/growth/core'
import { Btn, Field, IconBtn, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { ContactPicker, Guard, Panel, type PickedContact } from '@/components/GrowthKit'
import { usePhone } from '@/lib/usePhone'
import { dialDigits } from '@/lib/digits'

type Line = { name: string; qty: string; price: string }

export default function NewQuote() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_q_new')} />
      <Guard feature="allow_quotes" perm="growth" need="edit" area={gt('gr_quotes')}><QuoteForm /></Guard>
    </Screen>
  )
}

function QuoteForm() {
  const { t, fmtNumber } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const errText = useErrorText()
  const money = useMoney()
  const { who } = usePhone()
  const params = useLocalSearchParams<{ contact_id?: string; name?: string; phone?: string; deal_id?: string }>()
  const [contact, setContact] = useState<PickedContact | null>(params.contact_id ? { id: params.contact_id, name: params.name || null, phone: params.phone || '' } : null)
  const [name, setName] = useState(params.name || '')
  const [phone, setPhone] = useState(dialDigits(params.phone))
  const [title, setTitle] = useState('')
  const [lines, setLines] = useState<Line[]>([{ name: '', qty: '1', price: '' }])
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null)
  const parsed = quoteLines(lines)

  const pick = (c: PickedContact) => { setContact(c); setName(c.name || ''); setPhone(dialDigits(c.phone)) }
  const setLine = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  const save = async (send: boolean) => {
    if (!parsed.items.length) { toast(gt('gr_q_need_item'), 'error'); return }
    if (parsed.invalid) { toast(gt('gr_q_bad_line'), 'error'); return }
    if (send && phoneDigits(phone).length < 7) { toast(gt('gr_q_need_phone'), 'error'); return }
    setBusy(send ? 'send' : 'draft')
    try {
      const r = await api<{ quote: { id: string } }>('/api/growth/quotes', {
        method: 'POST',
        body: {
          title: title.trim() || undefined, customer_name: name.trim() || undefined, customer_phone: phoneDigits(phone) || undefined,
          contact_id: contact?.id, deal_id: params.deal_id || undefined,
          items: parsed.items.map(i => ({ name: i.name, qty: i.qty, unit_price: i.unit_price })),
        },
      })
      if (send) {
        try {
          await api(`/api/growth/quotes/${r.quote.id}/send`, { method: 'POST' })
          toast(gt('gr_q_sent_toast'))
        } catch (e) {
          toast(`${gt('gr_q_saved_not_sent')} ${errText(e)}`, 'error')
        }
      } else toast(gt('gr_q_saved_toast'))
      router.replace(`/quotes/${r.quote.id}`)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingVertical: 8, paddingBottom: 40, gap: 14 }} keyboardShouldPersistTaps="handled">
        <Panel title={gt('gr_q_customer')} right={<Btn title={contact ? gt('gr_change') : gt('gr_pick_contact')} icon="users" variant="outline" size="sm" onPress={() => setPicking(true)} />}>
          {contact ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, backgroundColor: C.chip }}>
              <Icon name="user" size={16} color={C.chipInk} />
              <T w="medium" size={13.5} color={C.chipInk} style={{ flex: 1 }} numberOfLines={1}>{who(contact.name, contact.phone)}</T>
              <Pressable accessibilityRole="button" accessibilityLabel={t('cx_clear')} hitSlop={10} onPress={() => setContact(null)}><Icon name="close" size={16} color={C.chipInk} /></Pressable>
            </View>
          ) : null}
          <Field label={gt('gr_q_customer_name')} value={name} onChangeText={setName} maxLength={160} />
          <Field label={gt('gr_q_customer_phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" ltr maxLength={20} hint={gt('gr_phone_hint')} />
        </Panel>

        <Panel title={gt('gr_q_details')}>
          <Field label={gt('gr_q_title')} value={title} onChangeText={setTitle} maxLength={200} placeholder={gt('gr_q_title_ph')} />
        </Panel>

        <Panel title={gt('gr_q_items')} right={<Ltr w="bold" size={15}>{money(parsed.total, null)}</Ltr>}>
          {lines.map((l, i) => (
            <View key={i} style={{ gap: 8, paddingBottom: 10, borderBottomWidth: i === lines.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                <View style={{ flex: 1 }}><Field label={gt('gr_q_item_name', { n: i + 1 })} value={l.name} onChangeText={v => setLine(i, { name: v })} maxLength={200} /></View>
                {lines.length > 1 ? <IconBtn name="trash" label={gt('gr_q_remove_item')} size={44} onPress={() => setLines(ls => ls.filter((_, j) => j !== i))} /> : null}
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Field label={gt('gr_q_qty')} value={l.qty} onChangeText={v => setLine(i, { qty: v })} keyboardType="decimal-pad" ltr /></View>
                <View style={{ flex: 1.4 }}><Field label={gt('gr_q_price')} value={l.price} onChangeText={v => setLine(i, { price: v })} keyboardType="decimal-pad" ltr /></View>
              </View>
            </View>
          ))}
          {lines.length < 30 ? <Btn title={gt('gr_q_add_item')} icon="plus" variant="ghost" size="sm" onPress={() => setLines(ls => [...ls, { name: '', qty: '1', price: '' }])} /> : null}
          <T size={12} color={C.muted}>{gt('gr_q_tax_note', { n: fmtNumber(parsed.items.length) })}</T>
        </Panel>

        <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16 }}>
          <Btn title={gt('gr_q_save_draft')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'draft'} disabled={!!busy} onPress={() => void save(false)} />
          <Btn title={gt('gr_q_save_send')} icon="whatsapp" variant="teal" size="md" style={{ flex: 1.3 }} loading={busy === 'send'} disabled={!!busy} onPress={() => void save(true)} />
        </View>
      </ScrollView>
      <ContactPicker visible={picking} onClose={() => setPicking(false)} onPick={pick} />
    </KeyboardAvoidingView>
  )
}
