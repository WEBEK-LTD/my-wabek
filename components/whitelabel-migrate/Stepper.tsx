// Horizontal milestone tracker (branded app: requested → building → in review → live;
// migration: requested → scheduled → in progress → review → done).
import { CheckIcon, ExclamationTriangleIcon } from '@heroicons/react/24/solid'
import { cn } from '@/components/ui'

export function Stepper({ steps, active, alert, label }: { steps: string[]; active: number; alert?: boolean; label: string }) {
  return (
    <ol className="grid gap-3 sm:flex sm:items-start sm:gap-0" aria-label={label}>
      {steps.map((s, i) => {
        const done = i < active || (i === active && i === steps.length - 1)
        const current = i === active && !done
        return (
          <li key={s} className="flex items-center gap-2 sm:flex-1 sm:flex-col sm:items-center sm:gap-2 sm:text-center" aria-current={current ? 'step' : undefined}>
            <div className="flex w-auto items-center sm:w-full">
              <span className={cn('hidden h-0.5 flex-1 sm:block', i === 0 ? 'invisible' : i <= active ? 'bg-brand-teal' : 'bg-line')} aria-hidden="true" />
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                done ? 'bg-brand-gradient text-[#04282C]' : current ? (alert ? 'bg-warning-bg text-warning ring-2 ring-warning/40' : 'bg-ink text-canvas') : 'bg-surface-3 text-muted')}>
                {done ? <CheckIcon className="h-4 w-4" aria-hidden="true" /> : current && alert ? <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" /> : i + 1}
              </span>
              <span className={cn('hidden h-0.5 flex-1 sm:block', i === steps.length - 1 ? 'invisible' : i < active ? 'bg-brand-teal' : 'bg-line')} aria-hidden="true" />
            </div>
            <span className={cn('text-sm', done || current ? 'font-medium text-ink' : 'text-muted')}>{s}</span>
          </li>
        )
      })}
    </ol>
  )
}
