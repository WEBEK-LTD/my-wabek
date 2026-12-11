import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { v4 as uuidv4 } from 'uuid'
import { logAction, getClientIp } from '@/lib/middleware'

const planSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  price_monthly: z.number().min(0),
  price_yearly: z.number().min(0).optional(),
  // Core limits
  max_messages_month: z.number().min(-1),
  max_contacts: z.number().min(-1),
  max_instances: z.number().min(1),
  max_campaigns: z.number().min(-1),
  max_team_members: z.number().min(1).optional(),
  max_chatbot_flows: z.number().min(-1).optional(),
  max_quick_replies: z.number().min(-1).optional(),
  max_segments: z.number().min(-1).optional(),
  max_links: z.number().min(-1).optional(),
  max_sub_accounts: z.number().min(0).optional(),
  max_ai_replies: z.number().min(-1).optional(),
  // Feature flags
  allow_api_access: z.boolean().optional(),
  allow_chatbot: z.boolean().optional(),
  allow_automation: z.boolean().optional(),
  allow_analytics: z.boolean().optional(),
  allow_white_label: z.boolean().optional(),
  allow_sub_accounts: z.boolean().optional(),
  allow_reseller: z.boolean().optional(),
  allow_gift_invites: z.boolean().optional(),
  allow_ai: z.boolean().optional(),
  allow_commerce: z.boolean().optional(),
  allow_price_lists: z.boolean().optional(),
  max_products: z.number().min(-1).optional(),
  max_orders_month: z.number().min(-1).optional(),
  // CRM growth (migration 186)
  allow_quotes: z.boolean().optional(),
  allow_loyalty: z.boolean().optional(),
  allow_referrals: z.boolean().optional(),
  allow_review_requests: z.boolean().optional(),
  allow_auto_campaigns: z.boolean().optional(),
  allow_cart_recovery: z.boolean().optional(),
  max_quotes_month: z.number().min(-1).optional(),
  max_coupons: z.number().min(-1).optional(),
  max_cart_reminders: z.number().min(0).max(3).optional(),
  invite_credits: z.number().min(0).optional(),
  // CRM (migration 100)
  max_pipelines: z.number().min(-1).optional(),
  max_open_deals: z.number().min(-1).optional(),
  allow_crm: z.boolean().optional(),
  allow_crm_api: z.boolean().optional(),
  // CRM customers & tasks (migration 110)
  allow_crm_customers: z.boolean().optional(),
  allow_crm_dedupe: z.boolean().optional(),
  allow_lead_scoring: z.boolean().optional(),
  max_crm_custom_fields: z.number().min(-1).optional(),
  max_crm_saved_views: z.number().min(-1).optional(),
  // CRM support & documents (migration 166)
  allow_helpdesk: z.boolean().optional(),
  allow_csat: z.boolean().optional(),
  allow_knowledge_base: z.boolean().optional(),
  allow_esign: z.boolean().optional(),
  allow_contact_files: z.boolean().optional(),
  allow_warranties: z.boolean().optional(),
  max_kb_articles: z.number().min(-1).optional(),
  max_file_storage_mb: z.number().min(-1).optional(),
  // CRM reports (migration 203)
  allow_sales_reports: z.boolean().optional(),
  allow_advanced_reports: z.boolean().optional(),
  allow_weekly_report: z.boolean().optional(),
  allow_morning_brief: z.boolean().optional(),
  allow_custom_dashboards: z.boolean().optional(),
  max_dashboards: z.number().min(-1).optional(),
  allow_sales_goals: z.boolean().optional(),
  allow_bi_connectors: z.boolean().optional(),
  // CRM automation (migration 190)
  allow_deal_automation: z.boolean().optional(),
  allow_lead_assignment: z.boolean().optional(),
  allow_noreply_alerts: z.boolean().optional(),
  allow_sequences: z.boolean().optional(),
  allow_routing_rules: z.boolean().optional(),
  allow_shifts: z.boolean().optional(),
  allow_team_chat: z.boolean().optional(),
  max_automation_rules: z.number().min(-1).optional(),
  max_sequences: z.number().min(-1).optional(),
  // Display
  features: z.array(z.string()).default([]),
  is_active: z.boolean().default(true),
  sort_order: z.number().default(0),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = supabaseAdmin()

  // Admin-only. The public, active-only catalogue is GET /api/plans.
  const admin = await requireAdmin(req, res)
  if (!admin) return

  if (req.method === 'GET') {
    // Every plan, including inactive ones (each row carries is_active).
    const { data, error } = await db.from('plans').select('*').order('sort_order')
    if (error) {
      console.error('[admin plans] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load plans' })
    }
    return res.status(200).json({ plans: data || [] })
  }

  if (req.method === 'POST') {
    try {
      const body = planSchema.parse(req.body)
      const { data, error } = await db.from('plans').insert({ id: uuidv4(), ...body }).select().single()
      if (error) {
        console.error('[admin plans] create failed:', error.message)
        return res.status(500).json({ error: 'Failed to create plan' })
      }
      await logAction({ userId: admin.userId, action: 'admin_plan_create', resource: 'plan', resourceId: data?.id, details: { name: body.name }, ipAddress: getClientIp(req) })
      return res.status(201).json({ plan: data })
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid data', details: err.errors })
      return res.status(500).json({ error: 'Failed to create plan' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
