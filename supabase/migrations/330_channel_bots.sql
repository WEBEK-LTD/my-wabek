-- 330: bots and AI on the extra channels (Instagram / Messenger / Telegram /
-- SMS / email). Additive and idempotent.
--
-- channel_accounts.bot_settings — what runs on the account's inbound messages
-- (lib/channels/bot-routing.ts normalizeBotSettings):
--   { automation, ai_insights, chatbot, ai_reply, ai_agent: boolean,
--     config_instance_id: uuid | null }   -- WhatsApp number whose AI settings / agent config is used
-- Default '{}' = everything off: accounts keep the existing behaviour until
-- the owner turns something on. channel_accounts keeps its RLS (migration 250:
-- service role only).
--
-- bot_scheduled_jobs (migration 042) already allows instance_id NULL: a
-- channel conversation's delayed chatbot step / queued AI reply carries its
-- conversation in the payload (lib/bot-jobs-runner.ts).

ALTER TABLE public.channel_accounts ADD COLUMN IF NOT EXISTS bot_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'channel_accounts_bot_settings_object') THEN
    ALTER TABLE public.channel_accounts ADD CONSTRAINT channel_accounts_bot_settings_object CHECK (jsonb_typeof(bot_settings) = 'object');
  END IF;
END $$;

-- The bot loop guard and the AI history read a channel thread by account.
CREATE INDEX IF NOT EXISTS idx_messages_channel_thread
  ON public.messages (channel_account_id, contact_id, created_at DESC) WHERE channel_account_id IS NOT NULL;
