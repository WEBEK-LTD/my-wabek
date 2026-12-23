-- A saved sandbox test keeps how it was run: with the account's sending rules
-- (quiet hours, message limits) or without, and from which moment. Tests from
-- before this have neither and run without the rules.
ALTER TABLE public.sandbox_test_cases ADD COLUMN IF NOT EXISTS use_rules boolean;
ALTER TABLE public.sandbox_test_cases ADD COLUMN IF NOT EXISTS start_at timestamptz;

NOTIFY pgrst, 'reload schema';
