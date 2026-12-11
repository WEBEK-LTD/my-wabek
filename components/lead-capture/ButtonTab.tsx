// Lead capture → floating WhatsApp button settings with a live preview.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ComputerDesktopIcon, DevicePhoneMobileIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Card, Field, Input, Select, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/widgets'
import common from '@/locales/dashboard/lead-capture/common'
import visitor from '@/locales/dashboard/lead-capture/visitor'
import { translate } from '@/lib/i18n-local'
import { buildPrefill, waMeLink, type ButtonConfig } from '@/lib/lead-capture/core'
import {
  BrowserFrame, ColorField, NoNumberNotice, OVERVIEW_KEY, PageSkeleton, SaveBar, ViewOnlyNotice, WaGlyph, useErrText, type EmbedSettings, SectionTitle,
} from './shared'

const BG = ['#25D366', '#128C7E', '#12B5BE', '#0B1F24', '#6B9BF2', '#F28B9B']
const INK = ['#FFFFFF', '#0B1F24']
const DELAYS = [0, 3, 5, 10, 20, 30, 60]
const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)

export default function ButtonTab({ embed, canEdit, onGoInstall }: { embed: EmbedSettings; canEdit: boolean; onGoInstall: () => void }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useErrText()
  const qc = useQueryClient()
  const initial = useMemo(() => ({ enabled: embed.button_enabled, cfg: embed.button_config }), [embed])
  const [enabled, setEnabled] = useState(initial.enabled)
  const [cfg, setCfg] = useState<ButtonConfig>(initial.cfg)
  const [showOn, setShowOn] = useState(initial.cfg.show_on.join('\n'))
  const [hideOn, setHideOn] = useState(initial.cfg.hide_on.join('\n'))
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  useEffect(() => { setEnabled(initial.enabled); setCfg(initial.cfg); setShowOn(initial.cfg.show_on.join('\n')); setHideOn(initial.cfg.hide_on.join('\n')) }, [initial])

  const next: ButtonConfig = { ...cfg, show_on: lines(showOn), hide_on: lines(hideOn) }
  const dirty = enabled !== initial.enabled || JSON.stringify(next) !== JSON.stringify(initial.cfg)
  const set = <K extends keyof ButtonConfig>(k: K, v: ButtonConfig[K]) => setCfg(c => ({ ...c, [k]: v }))
  const save = useMutation(() => axios.put('/api/lead-capture/embed', { button_enabled: enabled, button_config: next }).then(r => r.data), {
    onSuccess: () => { qc.invalidateQueries(OVERVIEW_KEY); toast.success(tc('saved')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })
  const discard = () => { setEnabled(initial.enabled); setCfg(initial.cfg); setShowOn(initial.cfg.show_on.join('\n')); setHideOn(initial.cfg.hide_on.join('\n')) }
  const ro = !canEdit

  return (
    <div className="flex flex-col gap-4">
      {!embed.wa_phone && <NoNumberNotice onGo={onGoInstall} />}
      {ro && <ViewOnlyNotice />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <SectionTitle title={t('button_title')} subtitle={t('button_desc')} />
            <div className="mt-4">
              <Switch checked={enabled} onChange={setEnabled} disabled={ro || (!embed.wa_phone && !enabled)} label={t('button_enabled')} />
            </div>
          </Card>

          <Card>
            <SectionTitle title={t('appearance')} as="h3" />
            <div className="mt-4 grid gap-5">
              <Field label={tc('position')}>
                <Tabs variant="segmented" size="sm" idPrefix="btn-pos" className="self-start" value={cfg.position} onChange={v => !ro && set('position', v as ButtonConfig['position'])}
                  tabs={[{ id: 'left', label: tc('position_left') }, { id: 'right', label: tc('position_right') }]} aria-label={tc('position')} />
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label={t('color')}><ColorField value={cfg.color} onChange={c => set('color', c)} label={t('color')} swatches={BG} disabled={ro} /></Field>
                <Field label={t('text_color')}><ColorField value={cfg.text_color} onChange={c => set('text_color', c)} label={t('text_color')} swatches={INK} disabled={ro} /></Field>
              </div>
              <Field label={t('label')} hint={t('label_hint')}>
                <Input dir="auto" value={cfg.label} maxLength={40} onChange={e => set('label', e.target.value)} placeholder={t('label_ph')} disabled={ro} />
              </Field>
              <Field label={t('greeting')} hint={t('greeting_hint')}>
                <Input dir="auto" value={cfg.greeting} maxLength={160} onChange={e => set('greeting', e.target.value)} placeholder={t('greeting_ph')} disabled={ro} />
              </Field>
            </div>
          </Card>

          <Card>
            <SectionTitle title={t('behaviour')} as="h3" />
            <div className="mt-4 grid gap-5">
              <Field label={t('prefill')} hint={t('prefill_hint')}>
                <Textarea dir="auto" rows={3} value={cfg.prefill} maxLength={500} onChange={e => set('prefill', e.target.value)} placeholder={t('prefill_ph')} disabled={ro} />
              </Field>
              <Field label={t('delay')}>
                <Select value={String(cfg.delay_s)} onChange={e => set('delay_s', Number(e.target.value))} disabled={ro}
                  options={DELAYS.map(d => ({ value: String(d), label: d === 0 ? t('delay_now') : t('delay_s', { n: d }) }))} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Switch checked={cfg.mobile} onChange={v => set('mobile', v)} disabled={ro} label={t('mobile')} />
                <Switch checked={cfg.desktop} onChange={v => set('desktop', v)} disabled={ro} label={t('desktop')} />
              </div>
              <Switch checked={cfg.capture_utm} onChange={v => set('capture_utm', v)} disabled={ro} label={t('utm')} description={t('utm_hint')} />
            </div>
          </Card>

          <Card>
            <SectionTitle title={t('rules')} as="h3" />
            <div className="mt-4 grid gap-5 sm:grid-cols-2">
              <Field label={t('show_on')} hint={t('show_on_hint')}>
                <Textarea rows={4} dir="ltr" className="font-mono text-[13px]" value={showOn} onChange={e => setShowOn(e.target.value)} placeholder="/pricing" disabled={ro} />
              </Field>
              <Field label={t('hide_on')} hint={t('hide_on_hint')}>
                <Textarea rows={4} dir="ltr" className="font-mono text-[13px]" value={hideOn} onChange={e => setHideOn(e.target.value)} placeholder="/checkout*" disabled={ro} />
              </Field>
            </div>
          </Card>
          {canEdit && <SaveBar dirty={dirty} saving={save.isLoading} onSave={() => save.mutate()} onDiscard={discard} />}
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start" aria-label={tc('preview')}>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">{tc('preview')}</h3>
              <p className="text-xs text-muted">{tc('preview_hint')}</p>
            </div>
            <Tabs variant="segmented" size="sm" idPrefix="btn-dev" value={device} onChange={v => setDevice(v as 'desktop' | 'mobile')} aria-label={tc('preview')}
              tabs={[{ id: 'desktop', label: <span className="sr-only">{t('desktop')}</span>, icon: ComputerDesktopIcon }, { id: 'mobile', label: <span className="sr-only">{t('mobile')}</span>, icon: DevicePhoneMobileIcon }]} />
          </div>
          <ButtonPreview cfg={next} enabled={enabled && (device === 'mobile' ? next.mobile : next.desktop)} device={device} phone={embed.wa_phone} lang={lang} pageLabel={t('preview_page')} />
        </aside>
      </div>
    </div>
  )
}

function ButtonPreview({ cfg, enabled, device, phone, lang, pageLabel }: { cfg: ButtonConfig; enabled: boolean; device: 'desktop' | 'mobile'; phone: string | null; lang: string; pageLabel: string }) {
  const v = (k: keyof typeof visitor.en) => translate(visitor, lang, k)
  const href = waMeLink(phone, buildPrefill(cfg.prefill, {}, { captureUtm: false }))
  const side = cfg.position === 'left' ? 'left-4 items-start' : 'right-4 items-end'
  return (
    <BrowserFrame label={pageLabel} className={cn('mx-auto transition-[max-width]', device === 'mobile' ? 'max-w-[260px]' : 'max-w-full')}>
      <div className={cn('relative', device === 'mobile' ? 'h-[440px]' : 'h-[360px]')}>
        <PageSkeleton />
        {enabled && (
          <div className={cn('absolute bottom-4 flex flex-col gap-2', side)}>
            {cfg.greeting && (
              <div className={cn('relative max-w-[220px] rounded-2xl bg-white py-2.5 text-[13px] text-[#0b1f24] shadow-card', /[؀-ۿ]/.test(cfg.greeting) ? 'pe-3 ps-7' : 'pe-7 ps-3')}
                dir={/[؀-ۿ]/.test(cfg.greeting) ? 'rtl' : 'ltr'}>
                {cfg.greeting}
                <XMarkIcon className="absolute end-2 top-2 h-3.5 w-3.5 text-[#5b6b70]" aria-hidden="true" />
              </div>
            )}
            <a href={href || undefined} target="_blank" rel="noopener noreferrer" aria-label={cfg.label || v('wa')}
              className={cn('inline-flex h-12 items-center justify-center gap-2 rounded-full font-semibold shadow-dropdown', cfg.label ? 'px-4 text-sm' : 'w-12')}
              style={{ background: cfg.color, color: cfg.text_color }}>
              <WaGlyph className="h-6 w-6" />
              {cfg.label && <span>{cfg.label}</span>}
            </a>
          </div>
        )}
      </div>
    </BrowserFrame>
  )
}
