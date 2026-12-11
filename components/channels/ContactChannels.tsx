// Customer panel section: where this contact can be reached (channel
// identities merged on the contact) and "message on SMS / email".
import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import { Button, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/inbox'
import { isChannel, type Channel } from '@/lib/channels/types'
import { CHANNEL_ICON, CHANNEL_TINT } from './ChannelBadge'

interface Ident { channel: Channel; channel_account_id: string | null; account_name: string | null; external_id: string; display_name: string | null; username: string | null; last_seen_at: string | null }
interface Data { identities: Ident[]; can_start: { channel_account_id: string; channel: Channel; name: string }[] }

export function ContactChannels({ contactId, activeAccountId, readOnly, onOpenConversation, className }: {
  contactId: string; activeAccountId?: string | null; readOnly?: boolean
  onOpenConversation?: (conversationId: string, contactId: string) => void; className?: string
}) {
  const { t, fmtRelative } = useT(messages)
  const [starting, setStarting] = useState<string | null>(null)
  const { data, isLoading, isError } = useQuery<Data>(['channel-identities', contactId], () => axios.get('/api/channels/identities', { params: { contact_id: contactId } }).then(r => r.data), { staleTime: 30_000, retry: false })
  if (isError) return null
  const idents = (data?.identities || []).filter(i => isChannel(i.channel))
  const startable = (data?.can_start || []).filter(a => !idents.some(i => i.channel_account_id === a.channel_account_id))
  if (!isLoading && !idents.length && !startable.length) return null

  const start = async (accountId: string) => {
    setStarting(accountId)
    try {
      const { data: r } = await axios.post('/api/channels/identities', { contact_id: contactId, channel_account_id: accountId })
      if (r?.conversation_id) onOpenConversation?.(r.conversation_id, contactId)
    } catch { toast.error(t('err_send')) } finally { setStarting(null) }
  }

  return (
    <section className={cn('flex flex-col gap-3 border-b border-line-soft px-5 py-4', className)}>
      <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t('channels_title')}</h3>
      {isLoading ? <Skeleton lines={2} /> : (
        <ul className="flex flex-col gap-2">
          {idents.map(i => {
            const Icon = CHANNEL_ICON[i.channel]
            const handle = i.username ? `@${i.username}` : i.display_name || i.external_id
            return (
              <li key={`${i.channel_account_id}:${i.external_id}`} className={cn('flex items-center gap-2.5 rounded-xl px-2 py-1.5', i.channel_account_id === activeAccountId && 'bg-surface-2')}>
                <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', CHANNEL_TINT[i.channel])}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink"><bdi>{handle}</bdi></span>
                  <span className="block truncate text-xs text-muted">
                    {t(`ch_${i.channel}` as 'ch_sms')}{i.account_name ? <> · <bdi>{i.account_name}</bdi></> : <> · {t('disconnected_account')}</>}
                    {i.last_seen_at ? <> · {t('last_seen', { when: fmtRelative(i.last_seen_at) })}</> : null}
                  </span>
                </span>
              </li>
            )
          })}
          {!idents.length && <li className="text-sm text-muted">{t('identities_empty')}</li>}
        </ul>
      )}
      {!readOnly && startable.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {startable.map(a => (
            <Button key={a.channel_account_id} size="xs" variant="secondary" icon={CHANNEL_ICON[a.channel] || ChatBubbleLeftRightIcon}
              loading={starting === a.channel_account_id} onClick={() => start(a.channel_account_id)}>
              {t('start_on', { name: a.name })}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}
