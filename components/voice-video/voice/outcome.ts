// Call outcome → badge tone (pure).
import type { Tone } from '@/components/ui'

export const OUTCOMES = ['answered', 'booked', 'order', 'lead', 'forwarded', 'callback', 'voicemail', 'cap_reached', 'disabled', 'abandoned'] as const

export function outcomeTone(o: string | null | undefined): Tone {
  switch (o) {
    case 'booked': case 'order': return 'success'
    case 'lead': return 'violet'
    case 'forwarded': case 'callback': case 'voicemail': return 'warning'
    case 'cap_reached': case 'disabled': return 'danger'
    case 'answered': return 'brand'
    default: return 'neutral'
  }
}
