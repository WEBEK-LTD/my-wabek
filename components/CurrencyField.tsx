import React, { useEffect, useRef, useState } from 'react'
import { Field, Input, type FieldProps } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { isCurrencyCode } from '@/lib/currencies'
import messages from '@/locales/dashboard/currency'

type Props = Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'maxLength' | 'dir'> & { value: string; onChange: (code: string) => void }

/** Three letters, upper case. A code that does not exist (EGB, US) keeps the form from being sent. */
export function CurrencyInput({ value, onChange, onProblem, ...props }: Props & { onProblem?: (text: string) => void }) {
  const { t } = useT(messages)
  const ref = useRef<HTMLInputElement>(null)
  const [left, setLeft] = useState(false)
  const wrong: boolean = !!value && !isCurrencyCode(value as unknown)
  const problem = wrong ? t('invalid') : ''
  const shown = wrong && (left || value.length === 3) ? problem : ''
  useEffect(() => { ref.current?.setCustomValidity(problem) }, [problem])
  useEffect(() => { onProblem?.(shown) }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Input {...props} ref={ref} dir="ltr" maxLength={3} autoCapitalize="characters" value={value} invalid={!!shown}
      onFocus={() => setLeft(false)} onBlur={() => setLeft(true)} onInvalid={() => setLeft(true)}
      onChange={e => onChange(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
  )
}

/** Currency code with its label; the error stands under the field. */
export function CurrencyField({ label, hint, required, className, ...input }: Props & Pick<FieldProps, 'label' | 'hint' | 'required' | 'className'>) {
  const [problem, setProblem] = useState('')
  return <Field label={label} hint={hint} required={required} className={className} error={problem || undefined}><CurrencyInput {...input} onProblem={setProblem} /></Field>
}
