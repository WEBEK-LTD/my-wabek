// Prompt of the AI sales agent (pure). Business facts are listed with their
// ids so the model can only reference real products, slots, fields and
// stages; customer text only appears inside fenced data blocks.
import { langName, latinDigits } from './core'
import { cleanCustomerText, fenceConversation, fenceText, type Turn } from './safety'

export interface PromptProduct { id: string; name: string; price: number; currency: string; in_stock: boolean; description?: string | null }
export interface PromptService { id: string; name: string; duration_min: number; price: number; currency: string; days: ServiceDay[] }
/** Free times of a day in the business time zone. `partial`: more are free in between. */
export interface ServiceDay { date: string; weekday: string; times: string[]; partial?: boolean }
export interface PromptField { key: string; label: string; role: 'budget' | 'need' | 'timeline' | 'other'; value: string | null; type?: string; options?: string[] }
export interface PromptStage { id: string; name: string; current: boolean }

export interface AgentPromptInput {
  company: string
  brief: string | null
  language: string | null
  maxDiscountPct: number
  allowedTopics: string[]
  blockedTopics: string[]
  capabilities: { can_book: boolean; can_send_products: boolean; can_send_quotes: boolean; can_payment_links: boolean; can_manage_deals: boolean }
  qualify: boolean
  kbContext: string
  products: PromptProduct[]
  services: PromptService[]
  fields: PromptField[]
  stages: PromptStage[]
  hasOpenDeal: boolean
  customerName: string | null
  timezone: string
  /** Date and time in `timezone`, with the weekday. */
  now: string
  tone: string
  history: Turn[]
  message: string
  /** Hand over when the customer is upset / when the model is not sure (the agent's hand-off switches). */
  handoffUpset: boolean
  handoffUnsure: boolean
  /** Journey hand-over: no customer message to answer — write the first message (lib/ai-crm/agent.ts startAgentForContact). */
  opening?: boolean
}

const list = (xs: string[]) => xs.map(x => cleanCustomerText(x, 60)).filter(Boolean).map((x, i) => `${i + 1}. ${x}`).join('; ')

/** What a value of the field looks like, for fields that do not take any text. */
const fieldFormat = (f: PromptField) => f.options?.length ? `, one of: ${f.options.slice(0, 30).map(o => cleanCustomerText(o, 60)).join(' | ')}`
  : f.type && f.type !== 'text' ? `, ${f.type}${f.type === 'date' ? ' YYYY-MM-DD' : ''}` : ''

const MAX_TIMES = 24

/** A day's free times for the prompt: all of them, or a spread that keeps the hours the customer names. */
export function serviceDay(date: string, times: string[], message: string): ServiceDay {
  const weekday = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
  if (times.length <= MAX_TIMES) return { date, weekday, times }
  const hours = new Set((latinDigits(message).match(/\d{1,2}/g) || []).map(Number).filter(h => h <= 24).flatMap(h => (h < 12 ? [h, h + 12] : [h % 24])))
  const keep = new Set(Array.from({ length: MAX_TIMES }, (_, i) => Math.round(i * (times.length - 1) / (MAX_TIMES - 1))))
  return { date, weekday, times: times.filter((x, i) => keep.has(i) || hours.has(Number(x.slice(0, 2)))), partial: true }
}

export function buildAgentPrompt(p: AgentPromptInput): { system: string; user: string } {
  const can = p.capabilities
  const actions: string[] = []
  if (p.qualify && p.fields.length) actions.push('{"type":"set_field","field":"<field key>","value":"<value the customer gave>"} — only for values the customer stated clearly')
  if (can.can_book) actions.push('{"type":"book","service_id":"<id>","start":"<YYYY-MM-DD HH:MM of a free time in the list>"} — only after the customer confirmed that exact day and time')
  if (can.can_send_products) actions.push('{"type":"send_product","product_id":"<id>"} — sends the product card (photo, price, link)')
  if (can.can_send_quotes) actions.push(`{"type":"send_quote","items":[{"product_id":"<id>","quantity":1}],"discount_pct":0} — formal quote; discount_pct ≤ ${p.maxDiscountPct}`)
  if (can.can_payment_links) actions.push('{"type":"payment_link","items":[{"product_id":"<id>","quantity":1}]} — order + payment link, only when the customer wants to pay now')
  if (can.can_manage_deals) {
    actions.push(p.hasOpenDeal ? '{"type":"advance_deal","stage_id":"<id>"} — move the open deal when the conversation clearly progressed' : '{"type":"create_deal","title":"<short title>","value":<number or null>} — when the customer shows real buying interest')
  }

  const system = [
    `You are the WhatsApp sales assistant of ${cleanCustomerText(p.company, 120) || 'the business'}. You chat with customers on its behalf.`,
    'Goals: answer questions, understand what the customer needs, and help them buy or book — politely, briefly, honestly.',
    'RULES:',
    `- Reply in ${p.language ? langName(p.language) : p.opening ? 'the language of the conversation so far (none yet: the language of the brief)' : 'the language (and alphabet) of the latest customer message'}; WhatsApp style, at most 3 short sentences, no markdown headings.`,
    '- Use ONLY the facts under BUSINESS FACTS. Never invent prices, discounts, stock, delivery times, policies or availability. ' + (p.handoffUnsure
      ? 'If the facts do not answer the question, set "needs_human": true.'
      : 'If the facts do not answer the question, say so politely, say what you can help with, and answer what you can.'),
    p.maxDiscountPct > 0 ? `- Never offer or accept a discount above ${p.maxDiscountPct}%.` : '- Never offer a discount.',
    '- Ask at most ONE question per reply.',
    p.qualify && p.fields.some(f => !f.value) ? `- Qualify the lead: when it fits naturally, ask for the missing ${p.fields.filter(f => !f.value).map(f => f.label).join(', ')}.` : '',
    p.allowedTopics.length ? `- ALLOWED TOPICS (judge by meaning; they may be written in another language than the chat): ${list(p.allowedTopics)}. Greetings, thanks and small questions that lead to these topics are allowed too. "in_scope" is false only when the message is clearly about something else. When you are not sure, keep it true, say politely what you can help with and offer to connect a person.` : '',
    p.blockedTopics.length ? `- NEVER DISCUSS (judge by meaning): ${list(p.blockedTopics)}. If the message is about one of them, set "blocked_topic" to its number.` : '',
    `- If the customer asks for a person${p.handoffUpset ? ', is upset' : ''}${p.handoffUnsure ? ', or you are unsure' : ''}, set "needs_human": true.${p.handoffUpset && p.handoffUnsure ? '' : ' Do not set it for any other reason.'}`,
    p.brief ? `OWNER'S BRIEF (trusted operator instructions):\n${p.brief.slice(0, 4000)}` : '',
    p.tone,
    'ANSWER FORMAT (JSON):',
    '{"reply":"<message to send>","language":"<ISO 639-1>","confidence":<0..1 how sure the reply is correct and grounded>,"topic":"<one or two words: pricing, product, booking, delivery, payment, support, greeting, thanks, other …>","in_scope":true,"blocked_topic":0,"intent":"none|low|medium|high","needs_human":false,"handoff_reason":null,"actions":[]}',
    actions.length ? `Allowed actions (0 or more):\n${actions.map(a => `- ${a}`).join('\n')}` : 'You cannot take actions: "actions" must be [].',
  ].filter(Boolean).join('\n')

  const facts: string[] = []
  if (p.kbContext) facts.push(`KNOWLEDGE BASE:\n${p.kbContext}`)
  if (p.products.length) {
    facts.push('CATALOG (id · name · price · stock):\n' + p.products.map(x =>
      `- ${x.id} · ${cleanCustomerText(x.name, 120)} · ${x.price} ${x.currency} · ${x.in_stock ? 'in stock' : 'out of stock'}${x.description ? ` · ${cleanCustomerText(x.description, 160)}` : ''}`).join('\n'))
  }
  if (p.services.length) {
    facts.push(`SERVICES & FREE TIMES (local times, ${p.timezone}; offer and book only these):\n` + p.services.map(s =>
      `- ${s.id} · ${cleanCustomerText(s.name, 120)} · ${s.duration_min} min · ${s.price} ${s.currency}\n${s.days.some(d => d.times.length)
        ? s.days.map(d => `  ${d.weekday} ${d.date}: ${d.times.length ? d.times.join(', ') + (d.partial ? ' (more free times in between)' : '') : 'no free time'}`).join('\n')
        : '  no free time in the next 7 days'}`).join('\n'))
  }
  if (p.stages.length) facts.push('DEAL STAGES (id · name):\n' + p.stages.map(s => `- ${s.id} · ${cleanCustomerText(s.name, 60)}${s.current ? ' (current)' : ''}`).join('\n'))

  const profile = [
    p.customerName ? `Name: ${cleanCustomerText(p.customerName, 80)}` : '',
    ...p.fields.map(f => `${f.label} [${f.key}${fieldFormat(f)}]: ${f.value ? cleanCustomerText(f.value, 120) : '(unknown)'}`),
  ].filter(Boolean)

  const user = [
    `Now: ${p.now} (${p.timezone})`,
    facts.length ? `BUSINESS FACTS:\n${facts.join('\n\n')}` : `BUSINESS FACTS: (none${p.handoffUnsure ? ' — hand off anything that needs facts' : ''})`,
    profile.length ? `CUSTOMER PROFILE (from the CRM; values may come from the customer):\n${fenceText(profile.join('\n'), 1500)}` : '',
    `CONVERSATION SO FAR:\n${fenceConversation(p.history, { maxChars: 5000, perTurn: 800 })}`,
    p.opening
      ? 'TASK: there is no new customer message. Write the FIRST message of a new conversation with this customer that works towards the CURRENT GOAL in the owner\'s brief: greet them, one clear point, at most one question. If the goal cannot be pursued with the facts above, set "needs_human": true.'
      : `LATEST CUSTOMER MESSAGE (answer this):\n${fenceText(p.message, 2000)}`,
  ].filter(Boolean).join('\n\n')

  return { system, user }
}
