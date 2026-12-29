-- Sign-in, claims and boards: what the website's pages need on top of the first migration.

-- Creates a profile at the first sign-in, and refreshes the username at later ones. Never touches `public` or `hidden`.
create function public.save_profile(p_id uuid, p_github_id bigint, p_username text) returns void
language sql set search_path = '' as $$
  insert into public.profiles as p (id, github_id, username) values (p_id, p_github_id, p_username)
  on conflict (id) do update set username = excluded.username
    -- A name never goes with another account's id, and so with another person's picture.
    where p.github_id = excluded.github_id;
$$;

-- What a claim would attach, and whether the profile already has a link. Null if the token is no good. Changes nothing.
create function public.preview_claim(p_claim_hash text, p_profile_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('periods', s.payload -> 'periods',
    'replaces', exists (select from public.shares o where o.profile_id = p_profile_id))
  from public.shares s where s.claim_hash = p_claim_hash and s.claim_expires_at > now();
$$;

-- The public board for one period and metric, best first: at most 100 people who chose to be listed, and nobody hidden.
-- Zero counts as no number. Equal values share a rank. The GitHub id is only for the picture.
-- shortcut: it sorts everyone in the period, once per board every five minutes. Past about 100,000 people, sort by each metric's index.
create function public.top_entries(p_period text, p_metric text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(t order by t.rank, lower(t.username), t.github_id), '[]') from (
    select rank() over (order by v.value desc), p.github_id, p.username, v.value, e.from_day, e.to_day, e.updated_at
    from public.leaderboard_entries e join public.profiles p on p.id = e.profile_id
    cross join lateral (select case p_metric when 'focus' then e.focus_seconds when 'prompts' then e.prompts
      when 'workspaces' then e.peak_workspaces when 'agents' then e.agents_at_once end) v(value)
    where e.period = p_period and v.value > 0 and p.public and not p.hidden and not e.hidden
    order by v.value desc, lower(p.username), p.github_id limit 100) t;
$$;

-- Said outright as well, so this doesn't rest on the first migration's defaults.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
