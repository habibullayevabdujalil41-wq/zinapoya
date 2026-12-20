create extension if not exists pgcrypto;

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  course text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists applications_created_at_idx on public.applications (created_at desc);
create index if not exists applications_status_idx on public.applications (status);

create table if not exists public.passkey_credentials (
  credential_id text primary key,
  admin_email text not null,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_type text not null,
  backed_up boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists passkey_credentials_admin_email_idx on public.passkey_credentials (admin_email);

create table if not exists public.auth_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null unique,
  admin_email text not null,
  purpose text not null check (purpose in ('register', 'login')),
  expires_at timestamptz not null
);

create table if not exists public.login_rate_limits (
  bucket_key text primary key,
  window_started_at timestamptz not null,
  attempts integer not null default 0
);

create index if not exists auth_challenges_expires_at_idx on public.auth_challenges (expires_at);
create index if not exists login_rate_limits_window_started_at_idx on public.login_rate_limits (window_started_at);

alter table public.applications enable row level security;
alter table public.passkey_credentials enable row level security;
alter table public.auth_challenges enable row level security;
alter table public.login_rate_limits enable row level security;

create or replace function public.consume_auth_challenge(
  p_challenge text,
  p_admin_email text,
  p_purpose text
)
returns table (challenge text)
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.auth_challenges c
  where c.challenge = p_challenge
    and c.admin_email = p_admin_email
    and c.purpose = p_purpose
    and c.expires_at > now()
  returning c.challenge;
$$;

create or replace function public.allow_login_attempt(
  p_bucket_key text,
  p_limit integer default 10,
  p_window_seconds integer default 900
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempts integer;
begin
  delete from public.login_rate_limits
  where window_started_at < now() - interval '1 day';

  insert into public.login_rate_limits (bucket_key, window_started_at, attempts)
  values (p_bucket_key, now(), 1)
  on conflict (bucket_key) do update
  set attempts = case
        when public.login_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
        else public.login_rate_limits.attempts + 1
      end,
      window_started_at = case
        when public.login_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
        else public.login_rate_limits.window_started_at
      end
  returning attempts into v_attempts;

  return v_attempts <= p_limit;
end;
$$;

revoke all on function public.consume_auth_challenge(text, text, text) from public, anon, authenticated;
revoke all on function public.allow_login_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_auth_challenge(text, text, text) to service_role;
grant execute on function public.allow_login_attempt(text, integer, integer) to service_role;

revoke all on public.applications, public.passkey_credentials, public.auth_challenges, public.login_rate_limits from public, anon, authenticated;
grant all on public.applications, public.passkey_credentials, public.auth_challenges, public.login_rate_limits to service_role;
