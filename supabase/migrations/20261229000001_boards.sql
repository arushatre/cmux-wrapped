-- Sign-in, claims and boards: what the website's pages need on top of the first migration.

-- In January an upload covers this week, last week, last year and this year.
alter table public.shares drop constraint shares_payload_check, add constraint shares_payload_check check (
  jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768
  and coalesce(jsonb_typeof(payload -> 'periods') = 'array', false)
  and jsonb_array_length(payload -> 'periods') <= 4);

-- Creates a profile at the first sign-in, and refreshes the username at later ones. Never touches `public` or `hidden`.
-- Returns false, and changes nothing, if the profile belongs to another GitHub account.
create function public.save_profile(p_id uuid, p_github_id bigint, p_username text) returns boolean
language sql set search_path = '' as $$
  -- Any conflict, because two first sign-ins at once can meet on the id or on the GitHub id.
  insert into public.profiles (id, github_id, username) values (p_id, p_github_id, p_username) on conflict do nothing;
  with saved as (
    -- A name never goes with another account's id, and so with another person's picture.
    update public.profiles set username = p_username where id = p_id and github_id = p_github_id
    returning id)
  select exists (select from saved);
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

-- Boards have no names of their own, because that would be text to moderate: the owner's, with a number once they have several.
create function public.board_name(p_board_id text) returns text
language sql stable set search_path = '' as $$
  select '@' || p.username || '’s board' || case when b.total > 1 then ' ' || b.number else '' end
  from (select id, owner_id, row_number() over (order by created_at, id) as number, count(*) over () as total from public.friend_boards
    where owner_id = (select owner_id from public.friend_boards where id = p_board_id)) b
  join public.profiles p on p.id = b.owner_id where b.id = p_board_id;
$$;

-- The boards somebody is on, their own first.
create function public.my_boards(p_profile_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', public.board_name(b.id), 'mine', b.owner_id = p_profile_id,
    'members', (select count(*) from public.friend_board_members o where o.board_id = b.id))
    order by b.owner_id = p_profile_id desc, m.joined_at, b.id), '[]')
  from public.friend_board_members m join public.friend_boards b on b.id = m.board_id where m.profile_id = p_profile_id;
$$;

-- What an invite leads to. Null if it is no good. The board's id only comes with it for somebody who is on it already. Changes nothing.
create function public.preview_invite(p_invite_hash text, p_profile_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('name', public.board_name(b.id),
    'members', (select count(*) from public.friend_board_members m where m.board_id = b.id),
    'id', (select m.board_id from public.friend_board_members m where m.board_id = b.id and m.profile_id = p_profile_id))
  from public.friend_boards b where b.invite_hash = p_invite_hash;
$$;

-- A friend board for one period and metric, as one of its members sees it. Null for anybody else, and for a board that doesn't exist.
-- Ranked as top_entries does it, then everybody without a number. Only the owner gets the other members' ids, for removing them.
create function public.friend_board(p_board_id text, p_profile_id uuid, p_period text, p_metric text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('name', public.board_name(b.id), 'mine', b.owner_id = p_profile_id, 'rows', (
    select jsonb_agg(t order by t.rank nulls last, lower(t.username), t.github_id) from (
      select case when v.value is not null then rank() over (order by v.value desc nulls last) end as rank,
        p.github_id, p.username, v.value, e.from_day, e.to_day, e.updated_at,
        case when b.owner_id = p_profile_id and p.id <> p_profile_id then p.id end as id
      from public.friend_board_members m join public.profiles p on p.id = m.profile_id
      left join public.leaderboard_entries e on e.profile_id = p.id and e.period = p_period and not e.hidden and not p.hidden
      cross join lateral (select nullif(case p_metric when 'focus' then e.focus_seconds when 'prompts' then e.prompts
        when 'workspaces' then e.peak_workspaces when 'agents' then e.agents_at_once end, 0)) v(value)
      where m.board_id = b.id) t))
  from public.friend_boards b
  where b.id = p_board_id and exists (select from public.friend_board_members m where m.board_id = b.id and m.profile_id = p_profile_id);
$$;

-- Said outright as well, so this doesn't rest on the first migration's defaults.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
