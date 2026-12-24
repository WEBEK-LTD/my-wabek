import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUturnLeftIcon, ChatBubbleLeftRightIcon, PencilSquareIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, Field, Select, Switch, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import type { ProviderDef } from '@/lib/integrations/registry'
import { MSG_LANGS, NOTIFY_DEFS, pickLang, type MsgLang } from '@/lib/integrations/messages'
import type { DetailResponse } from './DetailOverview'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { errMessage } from './shared'

type Key = keyof typeof messages.en

/** Per-message on/off switches and texts (with placeholders and a live preview). */
export function MessagesTab({ data, def, canEdit, onSaved }: { data: DetailResponse; def: ProviderDef; canEdit: boolean; onSaved: () => void }) {
  const { t, lang: uiLang } = useT(messages)
  const s = data.connection.settings || {}
  const defs = NOTIFY_DEFS.filter(d => d.scope === (def.category === 'shipping' ? 'shipping' : 'store'))
    .filter(d => d.key !== 'abandoned_cart' || def.capabilities.includes('abandoned_cart'))
  const [notify, setNotify] = useState<Record<string, boolean>>({})
  const [templates, setTemplates] = useState<Record<string, string>>({})
  const [language, setLanguage] = useState<string>('auto')
  const [instanceId, setInstanceId] = useState<string>('')
  const [cartDelay, setCartDelay] = useState<string>('60')
  const [editing, setEditing] = useState<string | null>(null)
  // The text in the box: it may be empty while somebody writes a new one.
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setNotify(Object.fromEntries(defs.map(d => [d.key, typeof s.notify?.[d.key] === 'boolean' ? s.notify[d.key] : d.defaultOn])))
    setTemplates({ ...(s.templates || {}) })
    setLanguage(s.language || 'auto')
    setInstanceId(s.instance_id || '')
    setCartDelay(String(s.cart_delay_minutes || 60))
  }, [data.connection.id, data.connection.settings]) // eslint-disable-line react-hooks/exhaustive-deps

  const previewLang: MsgLang = language === 'auto' ? pickLang(uiLang) : pickLang(language)
  const dirty = useMemo(() => JSON.stringify({ notify, templates, language, instanceId, cartDelay }) !== JSON.stringify({
    notify: Object.fromEntries(defs.map(d => [d.key, typeof s.notify?.[d.key] === 'boolean' ? s.notify[d.key] : d.defaultOn])),
    templates: s.templates || {}, language: s.language || 'auto', instanceId: s.instance_id || '', cartDelay: String(s.cart_delay_minutes || 60),
  }), [notify, templates, language, instanceId, cartDelay, s]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true)
    try {
      const tpl: Record<string, string> = {}
      for (const d of defs) tpl[d.key] = templates[d.key] || ''
      await axios.patch(`/api/integrations/connections/${data.connection.id}`, {
        notify, templates: tpl, language, instance_id: instanceId || null,
        ...(def.capabilities.includes('abandoned_cart') ? { cart_delay_minutes: Number(cartDelay) } : {}),
      })
      toast.success(t('n_saved'))
      setEditing(null)
      onSaved()
    } catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setSaving(false) }
  }

  const connected = data.instances.filter(i => i.status === 'connected')
  const delays = [15, 30, 60, 120, 180, 360, 720, 1440]

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card padding="none">
        <div className="p-5 sm:p-6"><CardHeader icon={ChatBubbleLeftRightIcon} title={t('n_title')} subtitle={t('n_desc')} /></div>
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {defs.map(d => {
            const custom = (templates[d.key] || '').trim()
            const text = custom || d.defaults[previewLang]
            const open = editing === d.key
            const write = (v: string) => { setDraft(v); setTemplates(tp => ({ ...tp, [d.key]: v.trim() === d.defaults[previewLang].trim() ? '' : v })) }
            return (
              <li key={d.key} className="p-5 sm:px-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-ink">{t(`n_key_${d.key}` as Key)}{custom && <Badge size="sm" tone="violet">{t('n_custom')}</Badge>}</p>
                    <p className="mt-0.5 text-sm text-muted">{t(`n_desc_${d.key}` as Key)}</p>
                  </div>
                  <Switch checked={!!notify[d.key]} onChange={v => setNotify(n => ({ ...n, [d.key]: v }))} disabled={!canEdit} aria-label={t(`n_key_${d.key}` as Key)} />
                </div>
                {open ? (
                  <div className="mt-4 space-y-3">
                    <Field label={t('n_text_label')} hint={draft.trim() ? t('n_text_hint') : t('n_text_empty')}>
                      <Textarea rows={6} maxLength={1000} showCount dir="auto" value={draft} onChange={e => write(e.target.value)} />
                    </Field>
                    <div>
                      <p className="mb-1.5 text-xs font-medium text-muted">{t('n_placeholders')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {d.placeholders.map(p => (
                          <button key={p} type="button" onClick={() => write(`${draft.trimEnd()} {{${p}}}`.trimStart())}
                            className="rounded-full bg-chip px-2.5 py-1 font-mono text-xs text-chip-ink transition hover:brightness-95" dir="ltr">{`{{${p}}}`}</button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ghost" icon={ArrowUturnLeftIcon} onClick={() => write(d.defaults[previewLang])}>{t('n_reset')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>{t('n_done')}</Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex items-start gap-3">
                    <MessageBubble text={text} lang={previewLang} muted={!notify[d.key]} />
                    {canEdit && <Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} onClick={() => { setDraft(text); setEditing(d.key) }} aria-label={t('n_edit')} />}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Card>

      <div className="space-y-5">
        <Card>
          <CardHeader title={t('n_options')} />
          <div className="mt-4 space-y-4">
            <Field label={t('n_language')} hint={t('n_language_hint')}>
              <Select value={language} onChange={e => { setLanguage(e.target.value); setEditing(null) }} disabled={!canEdit}
                options={[{ value: 'auto', label: t('n_lang_auto') }, ...MSG_LANGS.map(l => ({ value: l, label: t(`lang_${l}` as Key) }))]} />
            </Field>
            <Field label={t('n_instance')}>
              <Select value={instanceId} onChange={e => setInstanceId(e.target.value)} disabled={!canEdit}
                options={[{ value: '', label: t('n_instance_default') }, ...data.instances.map(i => ({ value: i.id, label: `${i.name || i.phone_number || i.id.slice(0, 8)}${i.status !== 'connected' ? ` · ${t('n_offline')}` : ''}` }))]} />
            </Field>
            {def.capabilities.includes('abandoned_cart') && (
              <Field label={t('n_cart_delay')} hint={t('n_cart_delay_hint')}>
                <Select value={cartDelay} onChange={e => setCartDelay(e.target.value)} disabled={!canEdit}
                  options={delays.map(m => ({ value: String(m), label: m <= 60 ? t('n_minutes', { n: m }) : t('n_hours', { n: m / 60 }) }))} />
              </Field>
            )}
            {!connected.length && <p className="rounded-card bg-warning-bg p-3 text-sm text-warning">{t('n_no_number')}</p>}
          </div>
        </Card>
        {canEdit && (
          <div className="sticky bottom-4 z-10">
            <Button fullWidth onClick={save} loading={saving} disabled={!dirty}>{t('n_save')}</Button>
          </div>
        )}
      </div>
      <div className="xl:col-span-2"><OfficialTemplates area="stores" /></div>
    </div>
  )
}

function MessageBubble({ text, lang, muted }: { text: string; lang: MsgLang; muted?: boolean }) {
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className={cn('min-w-0 flex-1 whitespace-pre-line rounded-2xl rounded-ss-md bg-[#DCF8C6] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#0B1F12] shadow-sm dark:bg-[#1F4D3A] dark:text-[#E8F6EC]',
        muted && 'opacity-50')}>
      {text.split(/(\{\{\w+\}\})/g).map((part, i) => /^\{\{\w+\}\}$/.test(part)
        ? <span key={i} dir="ltr" className="mx-0.5 inline-block rounded bg-black/10 px-1 font-mono text-[12px] dark:bg-white/15">{part.slice(2, -2)}</span>
        : <span key={i}>{part}</span>)}
    </div>
  )
}
