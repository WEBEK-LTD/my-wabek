import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError } from '@/lib/journeys/server'
import { accountPeople } from '@/lib/crm/server'
import { availableAdapters } from '@/lib/journeys/adapters'

/**
 * GET /api/journeys/options — pick lists for the builder's step settings:
 * segments, pipelines + stages, products, automation flows, team, numbers,
 * landing pages and lead forms (form trigger), sequences, custom fields and the connected adapters.
 * Each list degrades to [] when its area is not set up on this server.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, ['journeys', 'sandbox', 'landing'], { lapsed: true })
  if (!ctx) return
  const { db, userId } = ctx
  const list = async <T,>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => { try { const r = await p; return r.error ? [] : r.data || [] } catch { return [] } }
  try {
    const [segments, pipelines, stages, products, flows, instances, pages, fields, chatbots, sequences, forms, people] = await Promise.all([
      list(db.from('contact_segments').select('id, name, contact_count').eq('user_id', userId).order('name').limit(200)),
      list(db.from('crm_pipelines').select('id, name, position').eq('user_id', userId).order('position').limit(50)),
      list(db.from('crm_stages').select('id, pipeline_id, name, position').eq('user_id', userId).order('position').limit(500)),
      list(db.from('commerce_products').select('id, name, price, currency, image_url').eq('user_id', userId).eq('is_active', true).order('name').limit(300)),
      list(db.from('automation_flows').select('id, name, is_active, trigger_type').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)),
      list(db.from('whatsapp_instances').select('id, display_name, phone_number, status, instance_type').eq('user_id', userId).limit(20)),
      list(db.from('landing_pages').select('id, title, slug, kind').eq('user_id', userId).order('updated_at', { ascending: false }).limit(200)),
      list(db.from('crm_field_definitions').select('key, label, type').eq('user_id', userId).order('position').limit(200)),
      list(db.from('chatbot_flows').select('id, name, is_active').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)),
      list(db.from('crm_sequences').select('id, name, is_active').eq('user_id', userId).order('name').limit(200)),
      list(db.from('lead_forms').select('id, name').eq('user_id', userId).order('name').limit(200)),
      accountPeople(db, userId).catch(() => []),
    ])
    return res.status(200).json({
      segments, products, flows, chatbots, instances, landing_pages: pages, lead_forms: forms, sequences, fields,
      pipelines: (pipelines as Array<Record<string, unknown>>).map(p => ({ ...p, stages: (stages as Array<Record<string, unknown>>).filter(s => s.pipeline_id === p.id) })),
      members: people.map(p => ({ id: p.id, name: p.name, role: p.role })),
      adapters: Array.from(availableAdapters()),
    })
  } catch (e) { return sendError(res, e) }
}
