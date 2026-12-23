-- AI quota is given back when no usable answer came: a translation that could
-- not be read was counted although the agent saw nothing.
CREATE OR REPLACE FUNCTION public.ai_release_quota(p_user uuid, p_feature text, p_amount integer DEFAULT 1)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.ai_usage_monthly SET used = greatest(used - greatest(p_amount, 0), 0), updated_at = now()
   WHERE user_id = p_user AND feature = p_feature AND month = date_trunc('month', timezone('UTC', now()))::date;
$$;
REVOKE ALL ON FUNCTION public.ai_release_quota(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_release_quota(uuid, text, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
