// Prompt of the AI sales agent (pure). Business facts are listed with their
// ids so the model can only reference real products, slots, fields and
// stages; customer text only appears inside fenced data blocks.
import { langName } from './core'
import { cleanCustomerText, fenceConversation, fenceText, type Turn } from './safety'

export interface PromptProduct { id: string; name: string; price: number; currency: string; in_stock: boolean; description?: string | null }
export interface PromptService { id: string; name: string; duration_min: number; price: number; currency: string; slots: string[] }
export interface PromptField { key: string; label: string; role: 'budget' | 'need' | 'timeline' | 'other'; value: string | null }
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
  nowIso: string
  tone: string
  history: Turn[]
  message: string
  /** Journey hand-over: no customer message to answer — write the first message (lib/ai-crm/agent.ts startAgentForContact). */
  opening?: boolean
}

const list = (xs: string[]) => xs.map(x => cleanCustomerText(x, 60)).filter(Boolean).join(', ')

export function buildAgentPrompt(p: AgentPromptInput): { system: string; user: string } {
  const can = p.capabilities
  const actions: string[] = []
  if (p.qualify && p.fields.length) actions.push('{"type":"set_field","field":"<field key>","value":"<value the customer gave>"} — only for values the customer stated clearly')
  if (can.can_book) actions.push('{"type":"book","service_id":"<id>","start":"<exact ISO time from AVAILABLE SLOTS>"} — only after the customer confirmed that exact time')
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
    `- Reply in ${p.language ? langName(p.language) : 'the language the customer writes in'}; WhatsApp style, at most 3 short sentences, no markdown headings.`,
    '- Use ONLY the facts under BUSINESS FACTS. Never invent prices, discounts, stock, delivery times, policies or availability. If the facts do not answer the question, set "needs_human": true.',
    p.maxDiscountPct > 0 ? `- Never offer or accept a discount above ${p.maxDiscountPct}%.` : '- Never offer a discount.',
    '- Ask at most ONE question per reply.',
    p.qualify && p.fields.some(f => !f.value) ? `- Qualify the lead: when it fits naturally, ask for the missing ${p.fields.filter(f => !f.value).map(f => f.label).join(', ')}.` : '',
    p.allowedTopics.length ? `- Only help with: ${list(p.allowedTopics)}, greetings and thanks. Anything else → "needs_human": true.` : '',
    p.blockedTopics.length ? `- Never discuss: ${list(p.blockedTopics)} → "needs_human": true.` : '',
    '- If the customer is upset, asks for a person, or you are unsure, set "needs_human": true.',
    p.brief ? `OWNER'S BRIEF (trusted operator instructions):\n${p.brief.slice(0, 4000)}` : '',
    p.tone,
    'ANSWER FORMAT (JSON):',
    '{"reply":"<message to send>","language":"<ISO 639-1>","confidence":<0..1 how sure the reply is correct and grounded>,"topic":"<one or two words: pricing, product, booking, delivery, payment, support, greeting, thanks, other …>","intent":"none|low|medium|high","needs_human":false,"handoff_reason":null,"actions":[]}',
    actions.length ? `Allowed actions (0 or more):\n${actions.map(a => `- ${a}`).join('\n')}` : 'You cannot take actions: "actions" must be [].',
  ].filter(Boolean).join('\n')

  const facts: string[] = []
  if (p.kbContext) facts.push(`KNOWLEDGE BASE:\n${p.kbContext}`)
  if (p.products.length) {
    facts.push('CATALOG (id · name · price · stock):\n' + p.products.map(x =>
      `- ${x.id} · ${cleanCustomerText(x.name, 120)} · ${x.price} ${x.currency} · ${x.in_stock ? 'in stock' : 'out of stock'}${x.description ? ` · ${cleanCustomerText(x.description, 160)}` : ''}`).join('\n'))
  }
  if (p.services.length) {
    facts.push(`SERVICES & AVAILABLE SLOTS (times in ${p.timezone}; book only these exact ISO times):\n` + p.services.map(s =>
      `- ${s.id} · ${cleanCustomerText(s.name, 120)} · ${s.duration_min} min · ${s.price} ${s.currency}\n  slots: ${s.slots.length ? s.slots.join(', ') : 'none in the next days'}`).join('\n'))
  }
  if (p.stages.length) facts.push('DEAL STAGES (id · name):\n' + p.stages.map(s => `- ${s.id} · ${cleanCustomerText(s.name, 60)}${s.current ? ' (current)' : ''}`).join('\n'))

  const profile = [
    p.customerName ? `Name: ${cleanCustomerText(p.customerName, 80)}` : '',
    ...p.fields.map(f => `${f.label} [${f.key}]: ${f.value ? cleanCustomerText(f.value, 120) : '(unknown)'}`),
  ].filter(Boolean)

  const user = [
    `Now: ${p.nowIso} (${p.timezone})`,
    facts.length ? `BUSINESS FACTS:\n${facts.join('\n\n')}` : 'BUSINESS FACTS: (none — hand off anything that needs facts)',
    profile.length ? `CUSTOMER PROFILE (from the CRM; values may come from the customer):\n${fenceText(profile.join('\n'), 1500)}` : '',
    `CONVERSATION SO FAR:\n${fenceConversation(p.history, { maxChars: 5000, perTurn: 800 })}`,
    p.opening
      ? 'TASK: there is no new customer message. Write the FIRST message of a new conversation with this customer that works towards the CURRENT GOAL in the owner\'s brief: greet them, one clear point, at most one question. If the goal cannot be pursued with the facts above, set "needs_human": true.'
      : `LATEST CUSTOMER MESSAGE (answer this):\n${fenceText(p.message, 2000)}`,
  ].filter(Boolean).join('\n\n')

  return { system, user }
}
