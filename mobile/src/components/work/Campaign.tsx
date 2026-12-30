// Pieces of the campaign screens: the progress bar, the reason it waits, and the WhatsApp bubble.
import React from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { campaignFigures, campaignTrouble, postponed, startResult, type Campaign } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { T } from '@/components/ui'

/** Read, delivered, sent and failed as parts of everybody. */
export function DeliveryBar({ c, height = 7 }: { c: Campaign; height?: number }) {
  const wt = useWT()
  const { fmtNumber } = useI18n()
  const f = campaignFigures(c)
  const parts: [number, string][] = [[f.read, C.teal], [f.delivered - f.read, C.green], [Math.max(0, f.sent - f.delivered), '#9FDAD7'], [f.failed, C.dangerDot]]
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={`${wt('wk_cp_progress')}: ${wt('wk_cp_done_of', { done: fmtNumber(f.processed), total: fmtNumber(f.total) })}`} accessibilityValue={{ min: 0, max: 100, now: f.progress }}
      style={{ height, borderRadius: height / 2, backgroundColor: C.lineSoft, overflow: 'hidden', flexDirection: 'row' }}>
      {f.total ? parts.map(([n, color], i) => (n > 0 ? <View key={i} style={{ width: `${(n / f.total) * 100}%`, backgroundColor: color }} /> : null)) : null}
    </View>
  )
}

export function useTroubleText() {
  const wt = useWT()
  const { fmtDate, fmtTime } = useI18n()
  return (c: Campaign) => {
    const x = campaignTrouble(c), later = postponed(c)
    return x ? wt(`wk_t_${x}` as WorkKey) : later ? wt(`wk_st_${later}` as WorkKey, { time: `${fmtDate(c.scheduled_at)} ${fmtTime(c.scheduled_at)}` }) : null
  }
}

/** The text for the answer of a start. */
export function useStartText() {
  const wt = useWT()
  const { fmtDate, fmtTime, fmtNumber } = useI18n()
  return (answer: Record<string, unknown> | null) => {
    const r = startResult(answer)
    return {
      ok: r.ok,
      text: wt(`wk_st_${r.key}` as WorkKey, { offset: fmtNumber(r.vars.offset), total: fmtNumber(r.vars.total), sent: fmtNumber(r.vars.sent), failed: fmtNumber(r.vars.failed), time: r.at ? `${fmtDate(r.at)} ${fmtTime(r.at)}` : '—' }),
    }
  }
}

/** The message as WhatsApp shows it. */
export function Bubble({ text, file }: { text: string; file?: string | null }) {
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: '92%', padding: 12, borderRadius: 16, borderTopStartRadius: 4, backgroundColor: '#DCF8E3', gap: 6 }}>
      {file ? <T size={12} color={C.chipInk}>{file}</T> : null}
      <T size={14} selectable>{text}</T>
    </View>
  )
}
