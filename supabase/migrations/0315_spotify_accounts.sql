-- Spotify account tokens — one row per user, owner-only RLS. Tokens are written ONLY by the
-- spotify-auth edge function (service role); the client never reads this table directly.
-- 0315 — claimed on feat/s2-clubs 2026-12-05. Second Spotify token store, used only by the
-- spotify-auth edge function; the app itself still uses spotify_connections (0194).

create table if not exists public.spotify_accounts (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  access_token  text not null,
  refresh_token text not null,
  scope         text,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.spotify_accounts enable row level security;

-- Owner may see *whether* they're connected (not the raw tokens in practice — client calls the edge fn),
-- but we still scope by owner. No INSERT/UPDATE policy for anon/authenticated: only the service role writes.
drop policy if exists spotify_accounts_select_own on public.spotify_accounts;
create policy spotify_accounts_select_own
  on public.spotify_accounts for select
  using (auth.uid() = user_id);

-- No delete policy needed for clients; disconnect goes through the edge function (service role).
-- If you want client-initiated disconnect without the function, add:
-- create policy spotify_accounts_delete_own on public.spotify_accounts for delete using (auth.uid() = user_id);
