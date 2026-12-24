// Types and small pieces shared by the contracts screens.
import { Badge, type Tone } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/contracts'
import { displayPhone as phoneLabel, isHiddenNumber, isPlaceholderPhone } from '@/lib/channels/types'

export type ContractStatus = 'draft' | 'sent' | 'viewed' | 'signed' | 'declined' | 'expired' | 'void'

export interface ContractSummary {
  id: string
  title: string
  status: ContractStatus
  language: string
  contact_id: string | null
  template_id: string | null
  signer_name: string | null
  signer_phone: string
  sent_at: string | null
  viewed_at: string | null
  signed_at: string | null
  expires_at: string | null
  declined_reason: string | null
  has_pdf: boolean
  signed_pdf_hash: string | null
  body_hash: string | null
  /** Chosen for the send while it is a draft. */
  send_days?: number | null
  send_message?: string | null
  signature_method: 'draw' | 'type' | null
  created_at: string
  updated_at: string
}

export interface ContractTemplate {
  id: string
  name: string
  body: string
  language: string
  variables: string[]
  updated_at: string
}

export interface SendResult { contract: ContractSummary; link?: string; delivered?: boolean; delivery_error?: string | null }

export const STATUS_TONE: Record<ContractStatus, Tone> = {
  draft: 'neutral', sent: 'info', viewed: 'violet', signed: 'success', declined: 'danger', expired: 'warning', void: 'neutral',
}

export const LANGS = ['en', 'ar', 'fr', 'tr'] as const

export function ContractStatusBadge({ status, size = 'sm' }: { status: ContractStatus; size?: 'sm' | 'md' }) {
  const { t } = useT(messages)
  return <Badge tone={STATUS_TONE[status] || 'neutral'} size={size} dot pulse={status === 'sent' || status === 'viewed'}>{t(`st_${status}` as 'st_draft')}</Badge>
}

/** "+966 50 123 4567"-ish display of stored digits. */
export const displayPhone = (p: string | null | undefined) =>
  (isHiddenNumber(p) ? phoneLabel(p)! : p && !isPlaceholderPhone(p) ? `+${String(p).replace(/[^\d]/g, '')}` : '')

/** Latest meaningful time of a contract. */
export const lastActivity = (c: ContractSummary) => c.signed_at || c.viewed_at || c.sent_at || c.updated_at || c.created_at

export const BUILTIN_VARS = ['contact_name', 'contact_phone', 'contact_email', 'company_name', 'date'] as const
