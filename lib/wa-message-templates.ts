// The approved template an account chose for each automatic message (table
// wa_message_templates, migration 396; kinds in ./wa-message-kinds.ts).
// Server-side only. A sender does not call this itself: it passes
// `messageKind` to smartSend, sendText, sendCrmText or sendCustomerText.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { DEFAULT_CUSTOMER, pickLang } from './integrations/messages'
import { MESSAGE_KINDS, type KindMessage, type MessageKind } from './wa-message-kinds'

export interface KindTemplate {
  kind: MessageKind
  template_name: string
  language: string
  /** Body variables in the order they are filled; null = typed by hand, every value of the kind is sent. */
  variables: string[] | null
}

/** The account's rows for these kinds (none while migration 396 is missing). */
export async function loadKindTemplates(userId: string, kinds: MessageKind[]): Promise<KindTemplate[]> {
  const { data, error } = await supabaseAdmin().from('wa_message_templates')
    .select('kind, template_name, language, variables').eq('user_id', userId).in('kind', kinds)
  if (error && !isMissingDbObject(error)) throw new Error(error.message)
  if (error) warnMissingOnce('wa_message_templates', error)
  return (data || []) as KindTemplate[]
}

/** Saves the choices; an empty name removes the row. */
export async function saveKindTemplates(userId: string, choices: KindTemplate[]): Promise<void> {
  const db = supabaseAdmin()
  const chosen = choices.filter(c => c.template_name)
  const removed = choices.filter(c => !c.template_name).map(c => c.kind)
  if (chosen.length) {
    const { error } = await db.from('wa_message_templates')
      .upsert(chosen.map(c => ({ ...c, user_id: userId, updated_at: new Date().toISOString() })), { onConflict: 'user_id,kind' })
    if (error) throw error
  }
  if (removed.length) {
    const { error } = await db.from('wa_message_templates').delete().eq('user_id', userId).in('kind', removed)
    if (error) throw error
  }
}

/** The new variables of a template that was edited in Meta. Nothing changes when another template was chosen meanwhile. */
export async function updateKindVariables(userId: string, t: KindTemplate, variables: string[]): Promise<void> {
  const { error } = await supabaseAdmin().from('wa_message_templates').update({ variables, updated_at: new Date().toISOString() })
    .eq('user_id', userId).eq('kind', t.kind).eq('template_name', t.template_name).eq('language', t.language)
  if (error) throw error
}

/** The account's template for one message, filled in; null when none was chosen. */
export async function templateForKind(userId: string, m: KindMessage): Promise<{ name: string; language: string; components: unknown[] } | null> {
  const [row] = await loadKindTemplates(userId, [m.kind])
  if (!row) return null
  const { params, category } = MESSAGE_KINDS[m.kind]
  const value = (i: number) => m.params[i] || (params[i] === 'customer' ? DEFAULT_CUSTOMER[pickLang(row.language, 'en')] : '')
  const parameters = (row.variables || params.map((_, i) => String(i + 1))).slice(0, params.length)
    .map((name, i) => ({ type: 'text', ...(/^\d+$/.test(name) ? {} : { parameter_name: name }), text: value(i) }))
  const components: unknown[] = parameters.length ? [{ type: 'body', parameters }] : []
  // A code template also needs the code for the button that copies it.
  if (category === 'authentication') components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: value(0) }] })
  return { name: row.template_name, language: row.language, components }
}
