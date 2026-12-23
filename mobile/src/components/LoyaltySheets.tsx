// Loyalty sheets: adjust a customer's points, add a reward (app/loyalty).
import React, { useState } from 'react'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { adjustPoints, parseAmount, phoneDigits } from '@/lib/growth/core'
import { Btn, Field, Segmented, useToast } from './ui'
import { useRunner } from './CrmKit'
import { OptionChips, Sheet } from './GrowthKit'
import { usePhone } from '@/lib/usePhone'

/** Add or remove points for any customer by phone (the web "Adjust points" dialog). */
export function AdjustSheet({ visible, onClose, onDone, phone: fixedPhone, name: fixedName }: { visible: boolean; onClose: () => void; onDone: () => void; phone?: string; name?: string | null }) {
  const gt = useGT()
  const { who } = usePhone()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [mode, setMode] = useState<'add' | 'remove'>('add')
  const [phone, setPhone] = useState('')
  const [points, setPoints] = useState('')
  const [note, setNote] = useState('')
  const signed = adjustPoints(points, mode)
  const ph = fixedPhone || phoneDigits(phone)
  const submit = async () => {
    const ok = await run('adjust', () => api('/api/growth/loyalty/members', { method: 'POST', body: { action: 'adjust', phone: ph, name: fixedName || undefined, points: signed, note: note.trim() || undefined } }), gt('gr_l_adjusted'), onDone)
    if (ok) { setPoints(''); setNote(''); setPhone(''); onClose() }
  }
  return (
    <Sheet visible={visible} title={who(fixedName, fixedPhone, gt('gr_l_adjust'))} onClose={onClose}>
      <Segmented<'add' | 'remove'> value={mode} onChange={setMode} items={[{ key: 'add', label: gt('gr_l_add_points') }, { key: 'remove', label: gt('gr_l_remove_points') }]} />
      {!fixedPhone ? <Field label={gt('gr_q_customer_phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" ltr hint={gt('gr_phone_hint')} /> : null}
      <Field label={gt('gr_l_points')} value={points} onChangeText={setPoints} keyboardType="number-pad" ltr />
      <Field label={gt('gr_l_note')} value={note} onChangeText={setNote} maxLength={300} placeholder={gt('gr_l_note_ph')} />
      <Btn title={mode === 'add' ? gt('gr_l_add_points') : gt('gr_l_remove_points')} variant={mode === 'add' ? 'teal' : 'danger'} size="md" style={{ marginBottom: 12 }}
        disabled={!signed || ph.length < 7} loading={busy === 'adjust'} onPress={() => void submit()} />
    </Sheet>
  )
}

export function RewardSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: () => void }) {
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [name, setName] = useState('')
  const [cost, setCost] = useState('')
  const [type, setType] = useState<'fixed' | 'percent'>('fixed')
  const [value, setValue] = useState('')
  const c = Math.floor(parseAmount(cost)), v = parseAmount(value)
  const valid = !!name.trim() && c >= 1 && v > 0 && (type === 'fixed' || v <= 100)
  const submit = async () => {
    const ok = await run('reward', () => api('/api/growth/loyalty/rewards', { method: 'POST', body: { name: name.trim(), points_cost: c, discount_type: type, discount_value: v } }), gt('gr_l_reward_saved'), onDone)
    if (ok) { setName(''); setCost(''); setValue(''); onClose() }
  }
  return (
    <Sheet visible={visible} title={gt('gr_l_new_reward')} onClose={onClose}>
      <Field label={gt('gr_l_reward_name')} value={name} onChangeText={setName} maxLength={120} placeholder={gt('gr_l_reward_name_ph')} />
      <Field label={gt('gr_l_reward_cost')} value={cost} onChangeText={setCost} keyboardType="number-pad" ltr />
      <OptionChips<'fixed' | 'percent'> value={type} onChange={setType} items={[{ key: 'fixed', label: gt('gr_l_fixed') }, { key: 'percent', label: gt('gr_l_percent') }]} />
      <Field label={gt('gr_l_reward_value')} value={value} onChangeText={setValue} keyboardType="decimal-pad" ltr />
      <Btn title={gt('gr_save')} variant="teal" size="md" style={{ marginBottom: 12 }} disabled={!valid} loading={busy === 'reward'} onPress={() => void submit()} />
    </Sheet>
  )
}
