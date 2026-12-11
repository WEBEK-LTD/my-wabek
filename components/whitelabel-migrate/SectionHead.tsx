// CardHeader + a wrapping description (CardHeader's own subtitle is one truncated line).
import { CardHeader } from '@/components/ui'

export function SectionHead({ icon, title, description, action }: { icon?: React.ElementType; title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div>
      <CardHeader icon={icon} title={title} action={action} />
      {description && <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>}
    </div>
  )
}
