// CSAT / NPS surveys (#72): sent when a ticket is resolved or a conversation
// is closed; answered with interactive list rows (Cloud API) or a numbered
// text reply (WhatsApp Web); results per agent on /dashboard/csat.
import { supabaseAdmin } from '../supabase'
import { getUserPlan } from '../middleware'
import { getHelpdeskSettings, planAllows } from './server'
import { pickInstance, providerOf, sendCloudList, sendCrmText } from './messaging'
import { customerLang, customerText, type CustomerLang } from './customer-text'
import { parseSurveyReplyId, readSurveyText, surveyComment, surveyReplyId, surveyText, type SurveyKind } from './survey'
import { canUseWhatsApp } from '../channels/phone-display'

const digits = (p: string) => (p || '').replace(/[^0-9]/g, '')

export interface SurveyTriggerInput {
  ownerId: string
  trigger: 'ticket' | 'conversation'
  ticketId?: string | null
  conversationId?: string | null
  contactId?: string | null
  instanceId?: string | null
  agentId?: string | null
}

/** Rows of the survey list message (Cloud API). */
function listRows(surveyId: string, kind: SurveyKind, lang: CustomerLang) {
  if (kind === 'csat') return [5, 4, 3, 2, 1].map(n => ({ id: surveyReplyId(surveyId, n), title: `${'⭐'.repeat(n)}`, description: customerText(lang, `csat_${n}`) }))
  return [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => ({ id: surveyReplyId(surveyId, n), title: String(n), description: n === 10 ? customerText(lang, 'nps_high') : n === 1 ? customerText(lang, 'nps_low') : undefined }))
}

/**
 * Send the account's survey for a closed ticket / conversation when enabled.
 * Never throws; returns the survey id when one was sent.
 */
export async function maybeSendSurvey(p: SurveyTriggerInput): Promise<string | null> {
  try {
    const db = supabaseAdmin()
    if (!p.contactId) return null
    const settings = await getHelpdeskSettings(p.ownerId)
    if (!settings.survey_enabled) return null
    if (settings.survey_trigger !== 'both' && settings.survey_trigger !== p.trigger) return null
    if (!planAllows(await getUserPlan(p.ownerId), 'allow_csat')) return null

    const { data: contact } = await db.from('contacts').select('id, phone, opted_out, is_blocked').eq('id', p.contactId).eq('user_id', p.ownerId).maybeSingle()
    if (!contact || !canUseWhatsApp(contact.phone) || contact.opted_out || contact.is_blocked) return null
    const phone = digits(contact.phone)

    // One survey per ticket / conversation, and at most one a day per customer. One that was not delivered does not count.
    const since = new Date(Date.now() - 24 * 3600_000).toISOString()
    const dup = db.from('helpdesk_surveys').select('id').eq('user_id', p.ownerId).eq('phone', phone).neq('status', 'failed').gte('sent_at', since).limit(1)
    const { data: recent } = await dup
    if (recent?.length) return null
    if (p.ticketId) {
      const { data } = await db.from('helpdesk_surveys').select('id').eq('ticket_id', p.ticketId).neq('status', 'failed').limit(1)
      if (data?.length) return null
    }

    const inst = await pickInstance(p.ownerId, p.instanceId)
    if (!inst) return null
    const channel = providerOf(inst)
    const kind = settings.survey_kind
    const { data: u } = await db.from('users').select('language').eq('id', p.ownerId).maybeSingle()
    const lang = customerLang((u as { language?: string } | null)?.language)
    const question = (settings.survey_question && settings.survey_question.trim()) || customerText(lang, kind === 'nps' ? 'nps_question' : 'csat_question')

    const { data: row, error } = await db.from('helpdesk_surveys').insert({
      user_id: p.ownerId, kind, trigger: p.trigger, contact_id: contact.id, conversation_id: p.conversationId || null,
      ticket_id: p.ticketId || null, instance_id: inst.id, agent_id: p.agentId || null, phone, channel,
    }).select('id').single()
    if (error || !row) { if (error) console.error('[surveys] insert failed:', error.message); return null }

    const r = channel === 'cloud_api'
      ? await sendCloudList({ ownerId: p.ownerId, instance: inst, to: phone, contactId: contact.id, body: kind === 'nps' ? `${question}\n\n${customerText(lang, 'nps_zero_hint')}` : question, button: customerText(lang, 'survey_button'), rows: listRows(row.id, kind, lang) })
      : await sendCrmText({
        ownerId: p.ownerId, instanceId: inst.id, to: contact.phone, contactId: contact.id,
        text: surveyText(question, kind, true, { low: customerText(lang, 'nps_low'), high: customerText(lang, 'nps_high'), reply_hint: customerText(lang, kind === 'nps' ? 'nps_reply_hint' : 'csat_reply_hint') }),
      })
    if (!r.ok) {
      await db.from('helpdesk_surveys').update({ status: 'failed' }).eq('id', row.id)
      return null
    }
    if (p.ticketId) await db.from('helpdesk_ticket_events').insert({ ticket_id: p.ticketId, user_id: p.ownerId, actor_id: null, type: 'survey', data: { survey_id: row.id, sent: true, kind } })
    return row.id
  } catch (e) {
    console.error('[surveys] send failed:', e instanceof Error ? e.message : e)
    return null
  }
}

/** Nothing but the survey itself went out to the customer on this number since it was sent. */
async function surveyWasLast(db: ReturnType<typeof supabaseAdmin>, ownerId: string, s: { contact_id: string | null; instance_id: string | null; sent_at: string }): Promise<boolean> {
  if (!s.contact_id) return true
  let q = db.from('messages').select('id').eq('user_id', ownerId).eq('contact_id', s.contact_id).eq('direction', 'outbound').neq('status', 'failed').gte('created_at', s.sent_at)
  if (s.instance_id) q = q.eq('instance_id', s.instance_id)
  const { data } = await q.limit(2) // the survey is one of them
  return (data?.length || 0) < 2
}

/**
 * Inbound hook (both channels): when the message answers the customer's open
 * survey, record it, thank them and return true (the bots then stay quiet).
 */
export async function handleSurveyReply(p: { ownerId: string; from: string; text: string | null | undefined; replyId?: string | null }): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const phone = digits(p.from)
    if (!phone) return false
    type OpenSurvey = { id: string; kind: SurveyKind; ticket_id: string | null; contact_id: string | null; instance_id: string | null; expires_at: string; sent_at: string }
    let survey: OpenSurvey | null = null
    let score: number | null = null
    const byId = parseSurveyReplyId(p.replyId)
    if (byId) {
      const { data } = await db.from('helpdesk_surveys').select('id, kind, ticket_id, contact_id, instance_id, expires_at, sent_at, status')
        .eq('id', byId.surveyId).eq('user_id', p.ownerId).maybeSingle()
      if (!data) return false
      if (data.status !== 'sent') return true // already answered: swallow the duplicate tap
      survey = data as unknown as OpenSurvey
      score = byId.score
    } else {
      const { data } = await db.from('helpdesk_surveys').select('id, kind, ticket_id, contact_id, instance_id, expires_at, sent_at')
        .eq('user_id', p.ownerId).eq('phone', phone).eq('status', 'sent').gt('expires_at', new Date().toISOString())
        .order('sent_at', { ascending: false }).limit(1)
      if (!data?.length) return false
      survey = data[0] as unknown as OpenSurvey
      const read = readSurveyText(p.text, survey.kind)
      if (!read) return false // not an answer — normal conversation continues
      // A number alone answers the last question asked: after a bot's menu or a message of the team it is not the survey's.
      if (read.bare && !(await surveyWasLast(db, p.ownerId, survey))) return false
      score = read.score
    }
    const comment = byId ? null : surveyComment(p.text)
    const { data: upd } = await db.from('helpdesk_surveys')
      .update({ status: 'answered', score, comment, answered_at: new Date().toISOString() })
      .eq('id', survey.id).eq('status', 'sent').select('id')
    if (!upd?.length) return true
    if (survey.ticket_id) await db.from('helpdesk_ticket_events').insert({ ticket_id: survey.ticket_id, user_id: p.ownerId, actor_id: null, type: 'survey', body: comment, data: { survey_id: survey.id, score, kind: survey.kind } })
    const settings = await getHelpdeskSettings(p.ownerId)
    const { data: u } = await db.from('users').select('language').eq('id', p.ownerId).maybeSingle()
    const lang = customerLang((u as { language?: string } | null)?.language)
    await sendCrmText({ ownerId: p.ownerId, to: phone, instanceId: survey.instance_id, contactId: survey.contact_id, text: customerText(lang, 'survey_thanks', {}, settings.survey_thanks) })
    return true
  } catch (e) {
    console.error('[surveys] reply handling failed:', e instanceof Error ? e.message : e)
    return false
  }
}

/** Cron: surveys nobody answered in time. */
export async function expireSurveys(now: Date): Promise<number> {
  const { data, error } = await supabaseAdmin().from('helpdesk_surveys')
    .update({ status: 'expired' }).eq('status', 'sent').lt('expires_at', now.toISOString()).select('id')
  if (error) throw new Error(error.message)
  return data?.length || 0
}
