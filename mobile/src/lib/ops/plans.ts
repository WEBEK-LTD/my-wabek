// Plan columns shown in the app's plan comparison (same columns and order as the web pricing table,
// plus voice & video, field team and governance). Labels: `pc_<column>` in i18n/ops.ts.
export const COMPARE_GROUPS: { id: string; columns: string[] }[] = [
  { id: 'essentials', columns: ['max_messages_month', 'max_contacts', 'max_instances', 'max_team_members', 'max_campaigns', 'allow_chatbot', 'allow_ai', 'allow_automation', 'allow_analytics', 'allow_api_access'] },
  { id: 'crm', columns: ['allow_crm', 'max_pipelines', 'max_open_deals'] },
  { id: 'commerce', columns: ['allow_commerce', 'max_products', 'max_orders_month', 'allow_cod_confirm', 'allow_quotes'] },
  { id: 'growth', columns: ['allow_loyalty', 'allow_referrals', 'allow_review_requests', 'allow_cart_recovery'] },
  { id: 'support', columns: ['allow_helpdesk', 'allow_csat', 'allow_knowledge_base', 'allow_warranties'] },
  { id: 'scheduling', columns: ['allow_appointments', 'max_booking_staff', 'allow_queue'] },
  { id: 'sending', columns: ['allow_number_health', 'allow_warmup', 'allow_send_rules', 'allow_messaging_cost'] },
  { id: 'voice', columns: ['allow_voice_bot', 'max_voice_minutes_month', 'allow_ai_videos', 'max_ai_videos_month'] },
  { id: 'field', columns: ['allow_business_cards', 'allow_kiosk', 'allow_warranty_labels', 'allow_field_map'] },
  { id: 'governance', columns: ['allow_audit_log', 'allow_privacy_center', 'allow_backups', 'allow_sso', 'allow_agency_mode', 'allow_industry_templates'] },
]
