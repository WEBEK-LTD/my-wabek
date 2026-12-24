import { Field, Select } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/import-wizard'
import { FILE_ENCODINGS, type FileEncoding } from '@/lib/csv-file'

/** For a text file that does not say how its letters are saved: read it another way when names look wrong. */
export function EncodingChoice({ value, onChange, className, disabled }: { value: FileEncoding; onChange: (v: FileEncoding) => void; className?: string; disabled?: boolean }) {
  const { t } = useT(messages)
  return (
    <Field label={t('enc')} hint={t('enc_hint')} className={className}>
      <Select value={value} disabled={disabled} onChange={e => onChange(e.target.value as FileEncoding)}
        options={FILE_ENCODINGS.map(v => ({ value: v, label: t(v === 'utf-8' ? 'enc_utf8' : v === 'windows-1256' ? 'enc_arabic' : 'enc_latin') }))} />
    </Field>
  )
}
