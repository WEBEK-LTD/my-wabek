import { cn } from '@/components/ui'

export const COLORS = ['#12B5BE', '#8BE07A', '#F5C26B', '#B59CF5', '#F28B9B', '#5FD6D0', '#6B9BF2', '#E7A15C']

export function ColorPicker({ value, onChange, label }: { value: string; onChange: (c: string) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {COLORS.map(c => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} onClick={() => onChange(c)}
          className={cn('h-8 w-8 rounded-full ring-offset-2 ring-offset-surface transition', value === c ? 'ring-2 ring-ink' : 'hover:scale-110')} style={{ background: c }} />
      ))}
    </div>
  )
}
