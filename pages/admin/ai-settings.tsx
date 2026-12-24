import React, { useEffect, useMemo, useRef, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { AdjustmentsHorizontalIcon, BoltIcon, ChartBarIcon, CheckCircleIcon, CpuChipIcon, KeyIcon, SparklesIcon, XCircleIcon } from '@heroicons/react/24/outline'
import { AreaChart, Badge, Button, Card, CardHeader, Field, Input, PageHeader, ProgressBar, Select, Skeleton, StatCard, Switch } from '@/components/ui'
import { useApiError, useAdminT, type AdminT } from '@/components/admin/i18n'
import { ErrorState, Notice, SecretField } from '@/components/admin/shared'
import messages from '@/locales/admin/ai-settings'

const REVIEW_FIELDS = (t: AdminT<typeof messages.en>) => [
  { key: 'ai_review_interval_hours', label: t('reviewInterval'), def: '1', min: 1, max: 168, suffix: t('h'), hint: t('howOftenSchedulerRuns') },
  { key: 'ai_inactivity_hours', label: t('inactivityThreshold'), def: '2', min: 1, max: 168, suffix: t('h'), hint: t('conversationCountsAsEnded') },
  { key: 'ai_max_messages', label: t('maxMessagesAnalysed'), def: '100', min: 2, max: 200, suffix: '', hint: t('perConversationControlCost') },
  { key: 'ai_daily_limit', label: t('dailyRequestLimit'), def: '500', min: 1, max: 100_000, suffix: '', hint: t('maxAiCallsPer') },
]

const PROVIDER_NAME: Record<string, string> = { deepseek: 'DeepSeek', openai: 'OpenAI' }
const KEY_FIELD: Record<string, string> = { deepseek: 'ai_deepseek_api_key', openai: 'ai_openai_api_key' }

export default function AISettingsPage() {
  const { t, fmtShort, fmtNumber } = useAdminT(messages)
  const apiError = useApiError()
  const qc = useQueryClient()
  const fields = useMemo(() => REVIEW_FIELDS(t), [t])
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; model?: string; provider?: string; error?: string } | null>(null)
  const [newKey, setNewKey] = useState('')
  const [form, setForm] = useState<Record<string, string>>({})

  const { data, isLoading, isError, refetch } = useQuery<{ settings: Record<string, string> }>('admin-ai-settings', () => axios.get('/api/admin/ai-settings').then(r => r.data))
  const settings = useMemo(() => data?.settings || {}, [data])
  const initial = useMemo(() => {
    const f: Record<string, string> = { ai_provider: settings.ai_provider || 'deepseek' }
    for (const x of fields) f[x.key] = settings[x.key] || x.def
    return f
  }, [settings, fields])
  // One card saves on its own: what is typed in the other one stays.
  const before = useRef(initial)
  useEffect(() => {
    const old = before.current
    before.current = initial
    setForm(f => Object.fromEntries(Object.keys(initial).map(k => [k, f[k] !== undefined && f[k] !== old[k] ? f[k] : initial[k]])))
  }, [initial])
  const changed = fields.map(f => f.key).filter(k => form[k] !== undefined && form[k] !== initial[k])
  const provider = form.ai_provider || initial.ai_provider
  const keyField = KEY_FIELD[provider] || KEY_FIELD.deepseek
  const providerChanged = provider !== initial.ai_provider
  const outOfRange = (f: { key: string; min: number; max: number }) => !/^\d+$/.test(form[f.key] || '') || +form[f.key] < f.min || +form[f.key] > f.max

  const saveMut = useMutation((body: Record<string, string>) => axios.put('/api/admin/ai-settings', body), {
    onSuccess: () => { qc.invalidateQueries('admin-ai-settings'); toast.success(t('settingsSaved')) },
    onError: e => { toast.error(apiError(e, t('failedSave'))) },
  })
  const save = (updates: Record<string, string>) => saveMut.mutate(updates)
  // The key goes together with its provider: a key alone would be used for the other one.
  const saveProvider = () => saveMut.mutate({ ai_provider: provider, ...(newKey ? { [keyField]: newKey } : {}) }, { onSuccess: () => { setNewKey(''); setTestResult(null) } })

  const testConnection = async () => {
    setTesting(true); setTestResult(null)
    try {
      const r = await axios.post('/api/admin/ai-settings')
      setTestResult({ success: true, ...r.data })
      toast.success(t('connectionSuccessful'))
    } catch (e) {
      setTestResult({ success: false, error: apiError(e, t('failed')) })
      toast.error(t('connectionFailed'))
    }
    setTesting(false)
  }

  const enabled = settings.ai_reviews_enabled === 'true'
  const hasKey = settings[`has_${keyField}`] === 'true'
  const mask = hasKey ? settings[`${keyField}_masked`] : ''
  const platformKey = settings.key_source === 'env' // may belong to another provider than the one chosen here
  const today = new Date().toISOString().split('T')[0]
  const dailyUsage = parseInt(settings[`ai_usage_${today}`] || '0') || 0
  const monthlyUsage = parseInt(settings.ai_monthly_usage || '0') || 0
  const dailyLimit = parseInt(settings.ai_daily_limit || '500') || 500
  // The API returns per-day counters for the last 30 days (ai_usage_YYYY-MM-DD).
  const series = useMemo(() => {
    const days: { date: string; v: number }[] = []
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().split('T')[0]
      days.push({ date: d, v: parseInt(settings[`ai_usage_${d}`] || '0') || 0 })
    }
    return days
  }, [settings])

  return (
    <AdminLayout title={t('aiSettings')}>
      <PageHeader className="mb-6"
        eyebrow={t('ai')}
        title={t('aiQualityReviews')}
        description={t('configureAiProviderHow')}
      />

      {isError ? <ErrorState onRetry={() => refetch()} /> : (
        <div className="grid gap-5 lg:grid-cols-5">
          <div className="space-y-5 lg:col-span-3">
            <Card variant="deep" padding="lg" className="relative overflow-hidden">
              <div aria-hidden="true" className="pointer-events-none absolute -end-12 -top-16 h-48 w-48 rounded-full bg-violet opacity-30 blur-3xl" />
              <div className="relative flex flex-wrap items-center gap-4">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10"><SparklesIcon className="h-6 w-6 text-brand-green" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-semibold text-white">{t('automaticReviews')}</p>
                  <p className="text-sm text-deep-muted">{t('analyseTeamConversationsAutomatically')}</p>
                </div>
                {isLoading ? <Skeleton className="h-7 w-12 opacity-30" /> : (
                  <Switch checked={enabled} disabled={saveMut.isLoading} onChange={v => save({ ai_reviews_enabled: v ? 'true' : 'false' })} aria-label={t('enableReviews')} />
                )}
              </div>
            </Card>

            <Card className="space-y-4">
              <CardHeader icon={CpuChipIcon} title={t('provider')} action={<Badge tone={hasKey || (platformKey && settings.key_provider === provider) ? 'success' : 'warning'} dot>{hasKey ? t('keySet') : platformKey ? `${t('platformKey')}: ${PROVIDER_NAME[settings.key_provider]}` : t('noKey')}</Badge>} />
              {isLoading ? <Skeleton lines={3} /> : (
                <>
                  <Field label={t('aiProvider')} hint={t('deepseekDefaultSystemSupports')}>
                    <Select value={form.ai_provider || 'deepseek'} onChange={e => { setNewKey(''); setForm(f => ({ ...f, ai_provider: e.target.value })) }}
                      options={[{ value: 'deepseek', label: t('deepseekDefault') }, { value: 'openai', label: PROVIDER_NAME.openai }]} />
                  </Field>
                  <Field label={t('apiKeyOf', { provider: PROVIDER_NAME[provider] })} hint={t('storedDatabaseNeverShown')}>
                    <SecretField key={keyField} stored={mask} value={newKey || mask}
                      onChange={v => setNewKey(v.startsWith('••') ? '' : v)} placeholder="sk-…" />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {(newKey || providerChanged) && <Button icon={KeyIcon} loading={saveMut.isLoading} onClick={saveProvider}>{t(newKey && !providerChanged ? 'saveKey' : 'saveProvider')}</Button>}
                    <Button variant="secondary" icon={BoltIcon} loading={testing} disabled={!!newKey || providerChanged} onClick={testConnection}>{t('testConnection')}</Button>
                  </div>
                  {testResult && (
                    <Notice tone={testResult.success ? 'success' : 'danger'} icon={testResult.success ? CheckCircleIcon : XCircleIcon}>
                      {testResult.success ? t('connectedModel', { model: testResult.model }) : testResult.error}
                    </Notice>
                  )}
                </>
              )}
            </Card>

            <Card className="space-y-4">
              <CardHeader icon={AdjustmentsHorizontalIcon} title={t('reviewSettings')} />
              {isLoading ? <Skeleton lines={4} /> : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {fields.map(fl => (
                      <Field key={fl.key} label={fl.label} hint={fl.hint} error={form[fl.key] !== undefined && outOfRange(fl) ? t('numberBetween', { min: fmtNumber(fl.min), max: fmtNumber(fl.max) }) : undefined}>
                        <Input type="number" dir="ltr" min={fl.min} max={fl.max} value={form[fl.key] || ''} onChange={e => setForm(f => ({ ...f, [fl.key]: e.target.value }))}
                          endAdornment={fl.suffix ? <span className="text-xs text-muted">{fl.suffix}</span> : undefined} />
                      </Field>
                    ))}
                  </div>
                  <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-4">
                    {changed.length > 0 && <Button variant="ghost" onClick={() => setForm(f => ({ ...initial, ai_provider: f.ai_provider }))}>{t('discard')}</Button>}
                    <Button loading={saveMut.isLoading} disabled={!changed.length || fields.some(outOfRange)} onClick={() => save(Object.fromEntries(changed.map(k => [k, form[k]])))}>{t('save')}</Button>
                  </div>
                </>
              )}
            </Card>
          </div>

          <div className="space-y-5 lg:col-span-2">
            <div className="grid grid-cols-2 gap-3.5">
              <StatCard loading={isLoading} icon={BoltIcon} label={t('requestsToday')} value={fmtNumber(dailyUsage)} />
              <StatCard loading={isLoading} icon={ChartBarIcon} label={t('last30Days')} value={fmtNumber(monthlyUsage)} />
            </div>
            <Card className="space-y-4">
              <CardHeader title={t('dailyUsage')} />
              <ProgressBar size="md" label={t('dailyLimit')} value={dailyUsage} max={dailyLimit}
                valueText={`${fmtNumber(dailyUsage)} / ${fmtNumber(dailyLimit)}`} tone={dailyUsage / dailyLimit > 0.9 ? 'danger' : dailyUsage / dailyLimit > 0.7 ? 'warning' : 'gradient'} />
              {isLoading ? <Skeleton className="h-40" /> : series.some(d => d.v > 0) ? (
                <AreaChart height={170} labels={series.map(d => fmtShort(d.date))} series={[{ name: t('requests'), data: series.map(d => d.v), color: '#B59CF5' }]}
                  ariaLabel={t('aiRequestsPerDay')} />
              ) : (
                <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">{t('noRequestsLast30')}</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}
