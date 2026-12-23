-- Why the AI is paused for a customer (contacts.ai_opted_out): shown in the inbox
-- and on the contact page. A hand-off of the agent ends when the conversation is
-- resolved; a customer who asked for a person, and the team's own switch, stay.
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS ai_paused_reason text;

-- Customers who are paused now: the reason of the hand-off, when the agent has not
-- answered them since (after an answer it was the team who switched the AI off).
-- The daily reply limit ends at midnight and must not pause anybody longer.
WITH handed AS (
  SELECT DISTINCT ON (contact_id) contact_id, user_id, reason, created_at
    FROM public.ai_agent_actions
   WHERE kind = 'handoff' AND contact_id IS NOT NULL
   ORDER BY contact_id, created_at DESC
)
UPDATE public.contacts c
   SET ai_opted_out = h.reason IS DISTINCT FROM 'daily_cap', ai_paused_reason = nullif(h.reason, 'daily_cap')
  FROM handed h
 WHERE c.id = h.contact_id AND c.user_id = h.user_id AND c.ai_opted_out AND c.ai_paused_reason IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.ai_agent_actions r
      WHERE r.contact_id = h.contact_id AND r.kind = 'reply' AND r.created_at > h.created_at
   );

NOTIFY pgrst, 'reload schema';
