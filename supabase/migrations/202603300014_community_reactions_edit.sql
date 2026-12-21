-- Community reactions, plus edit for own posts and comments.

alter table public.community_posts
  add column if not exists updated_at timestamptz;

drop policy if exists "community_posts_update_own" on public.community_posts;
create policy "community_posts_update_own"
  on public.community_posts for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "community_replies_update_own" on public.community_replies;
create policy "community_replies_update_own"
  on public.community_replies for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.community_reactions (
  post_id uuid not null references public.community_posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'like'
    check (kind in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists community_reactions_post_idx
  on public.community_reactions (post_id);

alter table public.community_reactions enable row level security;

drop policy if exists "community_reactions_select_all" on public.community_reactions;
create policy "community_reactions_select_all"
  on public.community_reactions for select
  to anon, authenticated
  using (true);

drop policy if exists "community_reactions_insert_own" on public.community_reactions;
create policy "community_reactions_insert_own"
  on public.community_reactions for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "community_reactions_update_own" on public.community_reactions;
create policy "community_reactions_update_own"
  on public.community_reactions for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "community_reactions_delete_own" on public.community_reactions;
create policy "community_reactions_delete_own"
  on public.community_reactions for delete
  to authenticated
  using (auth.uid() = user_id);

do $$
begin
  begin
    alter publication supabase_realtime add table public.community_reactions;
  exception
    when duplicate_object then null;
  end;
end $$;
