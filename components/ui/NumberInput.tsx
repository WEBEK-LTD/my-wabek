import { useState } from 'react'
import { Input, type InputProps } from './Input'

/**
 * A whole or decimal number between `min` and `max`. What is typed stays as it
 * is until the field is left ("7" on the way to "75" is not pushed to 50); the
 * value handed on is always inside the limits.
 */
export function NumberInput({ value, onChange, min, max, ...rest }: Omit<InputProps, 'type' | 'value' | 'onChange' | 'onBlur' | 'min' | 'max'> & {
  value: number; onChange: (n: number) => void; min: number; max: number
}) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input {...rest} type="number" dir="ltr" min={min} max={max} value={text ?? value} onBlur={() => setText(null)}
      onChange={e => {
        setText(e.target.value)
        if (e.target.value) onChange(Math.min(max, Math.max(min, Number(e.target.value))))
      }} />
  )
}
