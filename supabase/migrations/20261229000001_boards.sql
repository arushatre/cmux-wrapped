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

-- Said outright as well, so this doesn't rest on the first migration's defaults.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
