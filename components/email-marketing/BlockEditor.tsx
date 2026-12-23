// Block editor of an email campaign: heading, text, image, button, divider, space.
import {
  ArrowDownIcon, ArrowUpIcon, Bars3BottomLeftIcon, CursorArrowRaysIcon, H1Icon, MinusIcon, PhotoIcon, PlusIcon, ArrowsUpDownIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Button, Dropdown, Field, Input, Select, Tabs, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-editor'
import { hexColor } from '@/lib/hex-color'
import { blockProblems, BLOCK_TYPES, cleanUrl, defaultBlock, type Align, type Block, type BlockType } from '@/lib/email-marketing/blocks'

const ICON: Record<BlockType, React.ElementType> = {
  heading: H1Icon, text: Bars3BottomLeftIcon, image: PhotoIcon, button: CursorArrowRaysIcon, divider: MinusIcon, spacer: ArrowsUpDownIcon,
}

type Key = keyof typeof messages.en

export function BlockEditor({ blocks, onChange, brandColor, disabled }: { blocks: Block[]; onChange: (b: Block[]) => void; brandColor: string; disabled?: boolean }) {
  const { t } = useT(messages)
  const update = (i: number, patch: Partial<Block>) => onChange(blocks.map((b, j) => (j === i ? { ...b, ...patch } as Block : b)))
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= blocks.length) return
    const next = blocks.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const add = (type: BlockType) => onChange([...blocks, defaultBlock(type, brandColor)])

  const addMenu = (
    <Dropdown label={t('add_block')} align="start" width="w-52"
      trigger={<Button variant="secondary" size="sm" icon={PlusIcon} disabled={disabled || blocks.length >= 60}>{t('add_block')}</Button>}
      items={BLOCK_TYPES.map(type => ({ label: t(`b_${type}` as Key), icon: ICON[type], onClick: () => add(type) }))} />
  )

  return (
    <div className="flex flex-col gap-3">
      {blocks.length === 0 && (
        <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t('no_blocks')}</p>
      )}
      {blocks.map((b, i) => {
        const Icon = ICON[b.type]
        return (
          <section key={b.id} aria-label={t(`b_${b.type}` as Key)} className="rounded-xl border border-line-soft bg-surface-2">
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{t(`b_${b.type}` as Key)}</span>
              {!disabled && (
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button size="icon-sm" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={i === 0} onClick={() => move(i, -1)} />
                  <Button size="icon-sm" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)} />
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_block')} onClick={() => onChange(blocks.filter((_, j) => j !== i))} className="hover:text-danger" />
                </div>
              )}
            </div>
            <fieldset disabled={disabled} className="flex flex-col gap-3 p-3">
              <BlockFields block={b} brandColor={brandColor} onChange={p => update(i, p)} />
            </fieldset>
          </section>
        )
      })}
      {!disabled && <div>{addMenu}</div>}
    </div>
  )
}

function AlignPicker({ value, onChange }: { value: Align; onChange: (a: Align) => void }) {
  const { t } = useT(messages)
  return (
    <Field label={t('f_align')}>
      <Tabs size="sm" variant="segmented" value={value} onChange={v => onChange(v as Align)} aria-label={t('f_align')}
        tabs={(['start', 'center', 'end'] as Align[]).map(a => ({ id: a, label: t(`align_${a}` as Key) }))} />
    </Field>
  )
}

function UrlInput({ label, value, onChange, httpsOnly, placeholder, error }: { label: string; value: string; onChange: (v: string) => void; httpsOnly?: boolean; placeholder?: string; error?: string }) {
  const bad = !!error
  return (
    <Field label={label} error={error}>
      <Input type="url" dir="ltr" inputMode="url" value={value} placeholder={placeholder || 'https://'} onChange={e => onChange(e.target.value)} invalid={bad}
        onBlur={() => { const u = cleanUrl(value, httpsOnly); if (u && u !== value) onChange(u) }} />
    </Field>
  )
}

function BlockFields({ block: b, brandColor, onChange }: { block: Block; brandColor: string; onChange: (p: Partial<Block>) => void }) {
  const { t } = useT(messages)
  // The same rules that decide whether the email can go out.
  const err = (field: 'url' | 'link' | 'label' | 'color') => {
    const p = blockProblems([b]).find(x => x.field === field)
    return p ? t(p.code) : undefined
  }
  switch (b.type) {
    case 'heading':
      return (
        <>
          <Field label={t('f_text')}><Input dir="auto" value={b.text} maxLength={300} placeholder={t('f_heading_ph')} onChange={e => onChange({ text: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('f_level')}>
              <Tabs size="sm" variant="segmented" value={String(b.level)} onChange={v => onChange({ level: v === '2' ? 2 : 1 })} aria-label={t('f_level')}
                tabs={[{ id: '1', label: t('level_1') }, { id: '2', label: t('level_2') }]} />
            </Field>
            <AlignPicker value={b.align} onChange={align => onChange({ align })} />
          </div>
        </>
      )
    case 'text':
      return (
        <>
          <Field label={t('f_text')}><Textarea dir="auto" rows={5} value={b.text} maxLength={5000} placeholder={t('f_text_ph')} onChange={e => onChange({ text: e.target.value })} /></Field>
          <AlignPicker value={b.align} onChange={align => onChange({ align })} />
        </>
      )
    case 'image':
      return (
        <>
          <UrlInput label={t('f_image_url')} value={b.url} onChange={url => onChange({ url })} httpsOnly error={err('url')} placeholder="https://…/image.jpg" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('f_image_alt')}><Input dir="auto" value={b.alt} maxLength={200} onChange={e => onChange({ alt: e.target.value })} /></Field>
            <Field label={t('f_width')}>
              <Tabs size="sm" variant="segmented" value={b.width} onChange={v => onChange({ width: v === 'half' ? 'half' : 'full' })} aria-label={t('f_width')}
                tabs={[{ id: 'full', label: t('width_full') }, { id: 'half', label: t('width_half') }]} />
            </Field>
          </div>
          <UrlInput label={t('f_image_link')} value={b.link} onChange={link => onChange({ link })} error={err('link')} />
        </>
      )
    case 'button':
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('f_label')} error={err('label')}><Input dir="auto" value={b.label} maxLength={80} placeholder={t('f_label_ph')} onChange={e => onChange({ label: e.target.value })} /></Field>
            <UrlInput label={t('f_url')} value={b.url} onChange={url => onChange({ url })} error={err('url')} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <AlignPicker value={b.align} onChange={align => onChange({ align })} />
            <Field label={t('f_color')} error={err('color')}>
              <div className="flex items-center gap-2">
                <input type="color" value={hexColor(b.color) || hexColor(brandColor) || '#0b8a92'} onChange={e => onChange({ color: e.target.value })} aria-label={t('f_color')}
                  className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1" />
                <Input dir="ltr" value={b.color} maxLength={7} invalid={!!err('color')} onChange={e => onChange({ color: e.target.value })} onBlur={() => { const c = hexColor(b.color); if (c && c !== b.color) onChange({ color: c }) }} className="font-mono" />
              </div>
            </Field>
          </div>
        </>
      )
    case 'spacer':
      return (
        <Field label={t('f_height')}>
          <Select value={b.height} onChange={e => onChange({ height: Number(e.target.value) })} options={[8, 16, 24, 32, 48, 64, 96].map(n => ({ value: n, label: `${n}` }))} />
        </Field>
      )
    case 'divider':
      return <div className={cn('h-px bg-line')} aria-hidden="true" />
  }
}
