// The WhatsApp bot engines (chatbot flows, AI auto-reply, CRM AI agent) take
// an `instance` (a whatsapp_instances row). On the extra channels they get a
// "channel instance" instead: an object of the same shape whose
// `instance_type` is 'channel' and which carries the conversation to answer.
// The engines check it at the few places that differ (sending, the messages
// thread they read, the AI configuration they use). No imports: safe for any
// module, unit-tested in tests/channels/bot-routing.test.ts.
import type { ExtraChannel } from './types'

export const CHANNEL_INSTANCE_TYPE = 'channel'

export interface ChannelBotTarget {
  channel: ExtraChannel
  /** channel_accounts.id — also the virtual instance id (scopes the messages thread). */
  accountId: string
  conversationId: string
  /** WhatsApp number whose AI settings / agent configuration this channel uses (null: AI off). */
  configInstanceId: string | null
}

export interface ChannelInstance {
  id: string
  user_id: string
  instance_type: typeof CHANNEL_INSTANCE_TYPE
  channel: ExtraChannel
  channel_target: ChannelBotTarget
  [k: string]: unknown
}

export function channelInstance(ownerId: string, target: ChannelBotTarget): ChannelInstance {
  return { id: target.accountId, user_id: ownerId, instance_type: CHANNEL_INSTANCE_TYPE, channel: target.channel, channel_target: target }
}

export function channelTargetOf(instance: unknown): ChannelBotTarget | null {
  const i = (instance || {}) as { instance_type?: unknown; channel_target?: unknown }
  if (i.instance_type !== CHANNEL_INSTANCE_TYPE || !i.channel_target || typeof i.channel_target !== 'object') return null
  const t = i.channel_target as ChannelBotTarget
  return t.accountId && t.conversationId && t.channel ? t : null
}

/** Column that scopes a conversation's messages: WhatsApp → instance_id, channels → channel_account_id. */
export const messageScopeColumn = (instance: unknown): 'instance_id' | 'channel_account_id' =>
  channelTargetOf(instance) ? 'channel_account_id' : 'instance_id'

/**
 * Agent actions that only change CRM data. Those that message the customer on
 * WhatsApp (product cards, quotes, payment links) or book with WhatsApp
 * confirmations stay off on the other channels.
 */
export const CHANNEL_AGENT_ACTIONS = ['set_field', 'create_deal', 'advance_deal'] as const
