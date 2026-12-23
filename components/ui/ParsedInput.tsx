import { useState } from 'react'
import { Input, type InputProps } from './Input'

/**
 * A text box for a value that is not text (a list, key=value pairs). The text stays as it was typed;
 * it is written anew only when the value changes from outside.
 */
export function ParsedInput<T>({ value, format, parse, onChange, ...rest }: Omit<InputProps, 'value' | 'onChange'> & {
  value: T; format: (v: T) => string; parse: (text: string) => T; onChange: (v: T) => void
}) {
  const [text, setText] = useState(() => format(value))
  const shown = format(parse(text)) === format(value) ? text : format(value)
  return <Input {...rest} value={shown} onChange={e => { setText(e.target.value); onChange(parse(e.target.value)) }} />
}
