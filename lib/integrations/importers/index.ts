// Self-serve import sources (#130) next to CSV / Excel / HubSpot / Zoho CRM.
export * from './rows'
export * from './rest'
export { parseVcards, MAX_VCARDS } from './vcard'
export { parseWhatsAppChat, chatToNotes, phoneFromParticipant, localToUtc, MAX_CHAT_NOTES } from './whatsapp-chat'

/** Every value of contact_import_jobs.source (migration 321). */
export const IMPORT_SOURCES = [
  'csv', 'xlsx', 'hubspot', 'zoho_crm', 'pipedrive', 'salesforce', 'bitrix24', 'kommo', 'zoho_bigin', 'google_contacts', 'vcard', 'whatsapp_chat',
] as const
export type ImportSource = (typeof IMPORT_SOURCES)[number]
export const isImportSource = (s: unknown): s is ImportSource => (IMPORT_SOURCES as readonly string[]).includes(String(s))
export { batchEnd, planRollback, rollbackAllowed, ROLLBACK_DAYS } from './rollback'
