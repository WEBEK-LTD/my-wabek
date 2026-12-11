// Live preview of a lead form, styled like the embed (public/embed/wabek.js).
import { translate } from '@/lib/i18n-local'
import visitor from '@/locales/dashboard/lead-capture/visitor'
import type { FormField, FormStyle } from '@/lib/lead-capture/core'
import { readableOn } from './shared'

export interface PreviewForm {
  fields: FormField[]
  style: FormStyle
  submit_label: string
  consent: string | null
}

export default function FormPreview({ form, lang }: { form: PreviewForm; lang: string }) {
  const v = (k: keyof typeof visitor.en) => translate(visitor, lang, k)
  const s = form.style
  const dark = s.theme === 'dark'
  const c = s.color
  const r = s.radius
  const pal = dark
    ? { bg: '#0f1c20', fg: '#e8f1f2', line: '#2a3b40', field: '#16262b' }
    : { bg: '#ffffff', fg: '#0b1f24', line: '#cfdadd', field: '#ffffff' }
  const control = { borderRadius: r, borderColor: pal.line, background: pal.field, color: pal.fg }
  const ctl = 'block w-full border px-3 text-[14px] outline-none'
  return (
    <form dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} onSubmit={e => e.preventDefault()} aria-hidden="true"
      className="flex flex-col gap-3.5 border p-5 font-sans" style={{ background: pal.bg, color: pal.fg, borderColor: pal.line, borderRadius: r + 4 }}>
      {form.fields.map(f => {
        const label = (
          <span className="text-[14px] font-semibold">
            {f.label}{f.required && <span className="ms-0.5 text-[#d92d20]">*</span>}
          </span>
        )
        if (f.type === 'checkbox') {
          return (
            <label key={f.key} className="flex items-start gap-2.5 text-[14px]">
              <input type="checkbox" tabIndex={-1} className="mt-0.5 h-[18px] w-[18px] shrink-0" style={{ accentColor: c }} readOnly />
              <span className="font-normal">{f.label}{f.required && <span className="ms-0.5 text-[#d92d20]">*</span>}</span>
            </label>
          )
        }
        return (
          <label key={f.key} className="flex flex-col gap-1.5">
            {label}
            {f.type === 'textarea' ? (
              <textarea tabIndex={-1} readOnly rows={3} placeholder={f.placeholder} className={`${ctl} min-h-[88px] py-2.5`} style={control} />
            ) : f.type === 'select' ? (
              <select tabIndex={-1} className={`${ctl} h-11`} style={control} value="" onChange={() => undefined}>
                <option value="">{f.placeholder || v('choose')}</option>
                {f.options.map(o => <option key={o}>{o}</option>)}
              </select>
            ) : (
              <input tabIndex={-1} readOnly dir={f.type === 'phone' || f.type === 'email' ? 'ltr' : undefined}
                placeholder={f.placeholder || (f.type === 'phone' ? v('phone_hint') : '')}
                className={`${ctl} h-11 placeholder:opacity-60`} style={{ ...control, textAlign: f.type === 'phone' && lang === 'ar' ? 'right' : undefined }}
                type={f.type === 'date' ? 'date' : 'text'} />
            )}
          </label>
        )
      })}
      {form.consent !== null && (
        <label className="flex items-start gap-2.5 text-[14px]">
          <input type="checkbox" tabIndex={-1} className="mt-0.5 h-[18px] w-[18px] shrink-0" style={{ accentColor: c }} readOnly />
          <span>{form.consent || v('consent')}</span>
        </label>
      )}
      <button type="button" tabIndex={-1} className="h-12 text-[15px] font-bold" style={{ background: c, color: readableOn(c), borderRadius: r }}>
        {form.submit_label || v('submit')}
      </button>
    </form>
  )
}
