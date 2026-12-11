-- 304: Team challenges and rewards (roadmap #121). Additive.
-- Distinct from goals / commissions (crm/reports): a challenge is a time-boxed
-- contest with a live leaderboard, badges and prizes a manager approves.
-- Scores are computed from real data (deals, tasks, CSAT, visits, replies).
--
-- team_challenges    the contest: metric, period, individual or team, prize
-- challenge_rewards  prize per winner, waiting for a manager's decision
-- member_badges      badges earned by members (winner, podium, target hit)

CREATE TABLE IF NOT EXISTS public.team_challenges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description      text CHECK (description IS NULL OR char_length(description) <= 1000),
  metric           text NOT NULL CHECK (metric IN ('deals_won', 'revenue', 'response_time', 'csat', 'visits', 'tasks_done')),
  mode             text NOT NULL DEFAULT 'individual' CHECK (mode IN ('individual', 'team')),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  target           numeric(14,2) CHECK (target IS NULL OR target >= 0),
  currency         text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),     -- revenue
  participants     uuid[] NOT NULL DEFAULT '{}',   -- users.id; empty = everyone in the team
  teams            jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ name, members: [users.id] }]
  prizes           jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ rank: 1, text: '...' }]
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'ended', 'cancelled')),
  notify           boolean NOT NULL DEFAULT true,
  leader_key       text,            -- current leader (to notify once on a change)
  results          jsonb,           -- final standings, frozen when the challenge ends
  computed_at      timestamptz,
  ended_at         timestamptz,
  created_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_team_challenges_user ON public.team_challenges (user_id, status, ends_at);
CREATE INDEX IF NOT EXISTS idx_team_challenges_due ON public.team_challenges (ends_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_team_challenges_created_by ON public.team_challenges (created_by);

CREATE TABLE IF NOT EXISTS public.challenge_rewards (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  challenge_id  uuid NOT NULL REFERENCES public.team_challenges(id) ON DELETE CASCADE,
  member_id     uuid REFERENCES public.users(id) ON DELETE CASCADE,  -- individual winner
  team_name     text,                                                -- team winner
  rank          integer NOT NULL CHECK (rank >= 1),
  score         numeric(14,2),
  prize         text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NOT NULL OR team_name IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS challenge_rewards_rank_key ON public.challenge_rewards (challenge_id, rank, COALESCE(member_id::text, team_name));
CREATE INDEX IF NOT EXISTS idx_challenge_rewards_user ON public.challenge_rewards (user_id, status);
CREATE INDEX IF NOT EXISTS idx_challenge_rewards_member ON public.challenge_rewards (member_id);
CREATE INDEX IF NOT EXISTS idx_challenge_rewards_decided_by ON public.challenge_rewards (decided_by);

CREATE TABLE IF NOT EXISTS public.member_badges (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  challenge_id  uuid REFERENCES public.team_challenges(id) ON DELETE CASCADE,
  badge         text NOT NULL CHECK (badge IN ('champion', 'podium', 'target_hit', 'team_winner')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS member_badges_key ON public.member_badges (challenge_id, member_id, badge);
CREATE INDEX IF NOT EXISTS idx_member_badges_user ON public.member_badges (user_id, member_id);
CREATE INDEX IF NOT EXISTS idx_member_badges_member ON public.member_badges (member_id);

ALTER TABLE public.team_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenge_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_badges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_challenges, public.challenge_rewards, public.member_badges FROM anon, authenticated;
GRANT ALL ON TABLE public.team_challenges, public.challenge_rewards, public.member_badges TO service_role;
