// Contact screen additions of track M2: company link, branch, RFM / churn chips, lead-score details,
// "enroll in sequence", "add to journey" and the AI summary. Each piece shows only when the plan and the
// member's role allow it; the server checks again.
import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Btn, Card, T, useToast } from '@/components/ui'
import { CardTitle, InfoRow } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

interface ContactLike { id: string; name?: string | null; phone?: string; company_id?: string | null; company_role?: string | null; branch_id?: string | null; rfm_segment?: string | null; churn_risk?: number | null }
interface Summary { id: string; summary: string; next_step: string | null; key_points: string[]; created_at: string }

export function ContactSalesBlock({ contact, canEdit }: { contact: ContactLike; canEdit: boolean }) {
  const st = useSalesT()
  const { fmtNumber, fmtRelative, lang } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const { can, allowed } = useFeatures()
  const { who } = usePhone()
  const name = who(contact.name, contact.phone, '')
  const showCompany = !!contact.company_id && can({ feature: 'allow_companies', perm: 'b2b' })
  const showBranch = !!contact.branch_id && can({ feature: 'allow_branches', perm: 'b2b' })
  const showRfm = !!contact.rfm_segment && can({ feature: 'allow_rfm', perm: 'insights' })
  const showChurn = contact.churn_risk != null && contact.churn_risk >= 35 && can({ feature: 'allow_churn_forecast', perm: 'insights' })
  const showScore = can({ feature: 'allow_lead_scoring', perm: 'crm' })
  const showSeq = canEdit && can({ feature: 'allow_sequences', perm: 'crm_automation', need: 'edit' })
  const showJourney = can({ feature: 'allow_journeys', perm: 'journeys', need: 'edit' })
  const showAi = can({ feature: 'allow_ai_summary' }) && (allowed('crm') || allowed('inbox') || allowed('contacts'))

  const [company, setCompany] = useState<string | null>(null)
  const [branch, setBranch] = useState<string | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [summarizing, setSummarizing] = useState(false)

  useEffect(() => {
    if (!showCompany) return
    api<{ company: { name: string } }>(`/api/crm/companies/${contact.company_id}`).then(r => setCompany(r.company.name)).catch(() => setCompany(null))
  }, [showCompany, contact.company_id])
  useEffect(() => {
    if (!showBranch) return
    api<{ branches: { id: string; name: string }[] }>('/api/crm/branches').then(r => setBranch(r.branches.find(b => b.id === contact.branch_id)?.name || null)).catch(() => setBranch(null))
  }, [showBranch, contact.branch_id])
  const loadSummary = useCallback(() => {
    if (!showAi) return
    api<{ summaries: Summary[] }>('/api/ai-crm/summary', { query: { contact_id: contact.id } }).then(r => setSummary(r.summaries[0] || null)).catch(() => setSummary(null))
  }, [showAi, contact.id])
  useEffect(() => { loadSummary() }, [loadSummary])

  const summarize = async () => {
    setSummarizing(true)
    try {
      const r = await api<{ summary: Summary }>('/api/ai-crm/summary', { method: 'POST', body: { contact_id: contact.id, lang } })
      setSummary(r.summary)
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      toast(code === 'no_messages' ? st('ai_no_messages') : code === 'quota_exceeded' ? st('ai_quota') : code === 'feature_off' ? st('ai_off') : errText(e), 'error')
    } finally { setSummarizing(false) }
  }

  const hasInfo = (showCompany && company) || (showBranch && branch) || showRfm || showChurn || showScore
  const hasActions = showSeq || showJourney
  if (!hasInfo && !hasActions && !showAi) return null

  return (
    <>
      {hasInfo || hasActions ? (
        <Card>
          {showRfm || showChurn ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
              {showRfm ? <Badge tone="violet" label={st(`rfm_${contact.rfm_segment}` as SalesKey)} /> : null}
              {showChurn ? <Badge tone={contact.churn_risk! >= 60 ? 'danger' : 'warning'} dot label={st('ct_churn', { n: fmtNumber(contact.churn_risk!) })} /> : null}
            </View>
          ) : null}
          {showCompany && company ? <InfoRow icon="building" label={st('ob_company')} value={contact.company_role ? `${company} · ${contact.company_role}` : company}
            onPress={() => router.push({ pathname: '/companies/[id]', params: { id: contact.company_id! } })} /> : null}
          {showBranch && branch ? <InfoRow icon="pin" label={st('ct_branch')} value={branch} /> : null}
          {showScore ? <InfoRow icon="star" label={st('sc_title')} value={st('sc_see')} onPress={() => router.push({ pathname: '/scoring/[id]', params: { id: contact.id, name } })} last={!hasActions} /> : null}
          {hasActions ? (
            <View style={{ gap: 8, marginTop: hasInfo ? 12 : 0 }}>
              {showSeq ? <Btn title={st('sq_enroll')} icon="send" size="md" variant="outline" onPress={() => router.push({ pathname: '/sequences/enroll', params: { contact_id: contact.id, name } })} /> : null}
              {showJourney ? <Btn title={st('jn_add')} icon="flag" size="md" variant="outline" onPress={() => router.push({ pathname: '/journeys/add', params: { contact_id: contact.id, name } })} /> : null}
            </View>
          ) : null}
        </Card>
      ) : null}
      {showAi ? (
        <Card style={{ gap: 8 }}>
          <CardTitle right={<Btn title={summary ? st('ai_refresh') : st('ai_summarize')} icon="sparkle" size="sm" variant="ghost" loading={summarizing} onPress={() => void summarize()} />}>{st('ai_title')}</CardTitle>
          {summary ? (
            <>
              <T size={13.5} selectable>{summary.summary}</T>
              {summary.key_points?.length ? summary.key_points.slice(0, 5).map(k => <T key={k} size={12.5} color={C.muted}>{`• ${k}`}</T>) : null}
              {summary.next_step ? <T w="semibold" size={13} color={C.brandInk}>{st('ai_next', { s: summary.next_step })}</T> : null}
              <T size={11.5} color={C.faint}>{fmtRelative(summary.created_at)}</T>
            </>
          ) : <T size={13} color={C.muted}>{st('ai_none')}</T>}
        </Card>
      ) : null}
    </>
  )
}
