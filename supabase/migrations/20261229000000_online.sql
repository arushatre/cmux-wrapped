-- Share links and leaderboards. See docs/ARCHITECTURE.md, section 6.
-- Only the website's server, using the secret key (service_role), may touch any of this.

-- Nothing created here, now or later, is open to the public roles.
-- PUBLIC's right to run functions is a global default, so it can't be revoked per schema.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  github_id bigint not null unique check (github_id > 0),
  username text not null check (username ~ '^[A-Za-z0-9_-]{1,39}$'),
  public boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.shares (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{12}$'),
  edit_hash text not null check (edit_hash ~ '^[0-9a-f]{64}$'),
  -- The API caps uploads at 16 KB. Postgres adds spaces when it prints JSON, so this allows more.
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768
    and coalesce(jsonb_typeof(payload -> 'periods') = 'array', false)
    and jsonb_array_length(payload -> 'periods') <= 3),
  profile_id uuid unique references public.profiles on delete cascade,
  claim_hash text unique check (claim_hash ~ '^[0-9a-f]{64}$'),
  claim_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((claim_hash is null) = (claim_expires_at is null)),
  check (profile_id is null or claim_hash is null)
);

create table public.leaderboard_entries (
  profile_id uuid not null references public.profiles on delete cascade,
  period text not null check (period ~ '^(week:20\d\d-W(0[1-9]|[1-4]\d|5[0-3])|year:20\d\d)$'),
  share_id text not null references public.shares on delete cascade,
  from_day date not null,
  to_day date not null,
  -- 25 hours a day, because the day the clocks go back has 25.
  focus_seconds integer check (focus_seconds between 0 and (to_day - from_day + 1) * 90000),
  prompts integer check (prompts between 0 and (to_day - from_day + 1) * 5000),
  peak_workspaces integer check (peak_workspaces between 0 and 1000),
  agents_at_once integer check (agents_at_once between 0 and 1000),
  hidden boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (profile_id, period),
  check (from_day <= to_day),
  -- Both days belong to the period. A week goes by its ISO year, a year by its calendar year.
  check (case when period like 'week:%' then
    period = to_char(from_day, '"week:"IYYY"-W"IW') and period = to_char(to_day, '"week:"IYYY"-W"IW')
  else
    period = to_char(from_day, '"year:"YYYY') and period = to_char(to_day, '"year:"YYYY')
  end)
);
create index on public.leaderboard_entries (share_id);
create index on public.leaderboard_entries (period, focus_seconds desc);
create index on public.leaderboard_entries (period, prompts desc);
create index on public.leaderboard_entries (period, peak_workspaces desc);
create index on public.leaderboard_entries (period, agents_at_once desc);

create table public.friend_boards (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{12}$'),
  owner_id uuid not null references public.profiles on delete cascade,
  invite_hash text unique check (invite_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index on public.friend_boards (owner_id);

create table public.friend_board_members (
  board_id text not null references public.friend_boards on delete cascade,
  profile_id uuid not null references public.profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (board_id, profile_id)
);
create index on public.friend_board_members (profile_id);

create table public.rate_limits (
  -- The pattern only fits "what:hash", so a raw IP address can't be stored by mistake.
  key text not null check (key ~ '^[a-z]{1,20}:[0-9a-f]{64}$'),
  window_start timestamptz not null,
  count integer not null default 1,
  primary key (key, window_start)
);

alter table public.profiles enable row level security;
alter table public.shares enable row level security;
alter table public.leaderboard_entries enable row level security;
alter table public.friend_boards enable row level security;
alter table public.friend_board_members enable row level security;
alter table public.rate_limits enable row level security;

-- Adds or updates a profile's entries from an upload. Never touches `hidden`.
create function public.write_entries(p_share_id text, p_profile_id uuid, p_payload jsonb) returns void
language sql set search_path = '' as $$
  insert into public.leaderboard_entries as e
    (profile_id, period, share_id, from_day, to_day, focus_seconds, prompts, peak_workspaces, agents_at_once)
  select p_profile_id, p.key, p_share_id, p."from", p."to", p.focus_seconds, p.prompts, p.peak_workspaces, p.agents_at_once
  from jsonb_to_recordset(p_payload -> 'periods') as p(
    key text, "from" date, "to" date, focus_seconds integer, prompts integer, peak_workspaces integer, agents_at_once integer)
  on conflict (profile_id, period) do update set
    share_id = excluded.share_id, from_day = excluded.from_day, to_day = excluded.to_day,
    focus_seconds = excluded.focus_seconds, prompts = excluded.prompts,
    peak_workspaces = excluded.peak_workspaces, agents_at_once = excluded.agents_at_once, updated_at = now();
$$;

-- Creates or updates a link. Returns 'claimed', 'unclaimed' or 'forbidden' (wrong edit token).
create function public.save_share(p_id text, p_edit_hash text, p_payload jsonb, p_claim_hash text) returns text
language plpgsql set search_path = '' as $$
declare
  v_profile uuid;
begin
  insert into public.shares as s (id, edit_hash, payload, claim_hash, claim_expires_at)
    values (p_id, p_edit_hash, p_payload, p_claim_hash, now() + interval '1 hour')
  on conflict (id) do update set
    payload = excluded.payload, updated_at = now(),
    claim_hash = case when s.profile_id is null then excluded.claim_hash end,
    claim_expires_at = case when s.profile_id is null then excluded.claim_expires_at end
    where s.edit_hash = excluded.edit_hash
  returning s.profile_id into v_profile;
  if not found then
    return 'forbidden';
  end if;
  if v_profile is null then
    return 'unclaimed';
  end if;
  perform public.write_entries(p_id, v_profile, p_payload);
  return 'claimed';
end $$;

-- Attaches a link to a profile and burns the claim token. Returns the link id, or null if the token is no good.
create function public.claim_share(p_claim_hash text, p_profile_id uuid, p_public boolean) returns text
language plpgsql set search_path = '' as $$
declare
  v_share text;
  v_payload jsonb;
begin
  -- One claim at a time per profile. Not "for update", which would also block entries being written.
  perform 1 from public.profiles where id = p_profile_id for no key update;
  if not found then
    return null;
  end if;
  -- A second claim with the same token waits here, then finds the token gone.
  select id, payload into v_share, v_payload from public.shares
    where claim_hash = p_claim_hash and claim_expires_at > now() for update;
  if not found then
    return null;
  end if;
  -- A link from another Mac stays online, but no longer counts for this profile.
  update public.shares set profile_id = null where profile_id = p_profile_id;
  delete from public.leaderboard_entries where profile_id = p_profile_id;
  update public.shares set profile_id = p_profile_id, claim_hash = null, claim_expires_at = null where id = v_share;
  update public.profiles set public = p_public where id = p_profile_id;
  perform public.write_entries(v_share, p_profile_id, v_payload);
  return v_share;
end $$;

-- Creates a board with its owner as the first member. Returns false if they already own 10.
create function public.create_board(p_id text, p_owner_id uuid, p_invite_hash text) returns boolean
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.profiles where id = p_owner_id for no key update;
  if not found or (select count(*) from public.friend_boards where owner_id = p_owner_id) >= 10 then
    return false;
  end if;
  insert into public.friend_boards (id, owner_id, invite_hash) values (p_id, p_owner_id, p_invite_hash);
  insert into public.friend_board_members (board_id, profile_id) values (p_id, p_owner_id);
  return true;
end $$;

-- Joins by invite. The status is 'joined' (also if already a member), 'full' or 'not_found'.
create function public.join_board(p_invite_hash text, p_profile_id uuid, out status text, out board_id text)
language plpgsql set search_path = '' as $$
begin
  -- The lock means two people can't both take the last place.
  select b.id into board_id from public.friend_boards b where b.invite_hash = p_invite_hash for update;
  if not found then
    status := 'not_found';
  elsif exists (select from public.friend_board_members m
                where m.board_id = join_board.board_id and m.profile_id = p_profile_id) then
    status := 'joined';
  elsif (select count(*) from public.friend_board_members m where m.board_id = join_board.board_id) >= 50 then
    status := 'full';
    board_id := null;
  else
    insert into public.friend_board_members values (board_id, p_profile_id);
    status := 'joined';
  end if;
end $$;

-- The owner removes someone, which also cancels the invite, or a member leaves. Returns whether anyone was removed.
create function public.remove_member(p_board_id text, p_actor_id uuid, p_member_id uuid) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.friend_boards where id = p_board_id for update;
  -- The owner can't leave their own board. They delete it instead.
  if not found or p_member_id = v_owner or p_actor_id not in (v_owner, p_member_id) then
    return false;
  end if;
  delete from public.friend_board_members where board_id = p_board_id and profile_id = p_member_id;
  if not found then
    return false;
  end if;
  if p_actor_id = v_owner then
    update public.friend_boards set invite_hash = null where id = p_board_id;
  end if;
  return true;
end $$;

-- Counts one request. Returns false once the limit for this window is passed.
create function public.hit_rate_limit(p_key text, p_window_seconds integer, p_limit integer) returns boolean
language sql set search_path = '' as $$
  insert into public.rate_limits as r (key, window_start)
    values (p_key, to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds))
  on conflict (key, window_start) do update set count = r.count + 1
  returning count <= p_limit;
$$;

-- Said outright as well, so this doesn't rest on the defaults above.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
