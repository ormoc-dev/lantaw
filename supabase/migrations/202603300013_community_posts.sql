-- Community feed: text posts, bug reports, and photos with captions.
-- Replaces the Rankings tab in the app.

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'post' check (kind in ('post', 'bug')),
  body text not null default ''
    check (char_length(body) <= 2000),
  image_path text,
  image_url text,
  author_name text,
  author_avatar text,
  created_at timestamptz not null default now(),
  constraint community_posts_has_content check (
    char_length(trim(body)) > 0
    or image_url is not null
  )
);

create index if not exists community_posts_created_idx
  on public.community_posts (created_at desc);

create index if not exists community_posts_kind_idx
  on public.community_posts (kind, created_at desc);

create index if not exists community_posts_user_idx
  on public.community_posts (user_id, created_at desc);

alter table public.community_posts enable row level security;

drop policy if exists "community_posts_select_all" on public.community_posts;
create policy "community_posts_select_all"
  on public.community_posts for select
  to anon, authenticated
  using (true);

drop policy if exists "community_posts_insert_own" on public.community_posts;
create policy "community_posts_insert_own"
  on public.community_posts for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "community_posts_delete_own" on public.community_posts;
create policy "community_posts_delete_own"
  on public.community_posts for delete
  to authenticated
  using (auth.uid() = user_id);

create table if not exists public.community_replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null
    check (char_length(trim(body)) > 0 and char_length(body) <= 1000),
  author_name text,
  author_avatar text,
  created_at timestamptz not null default now()
);

create index if not exists community_replies_post_idx
  on public.community_replies (post_id, created_at);

create index if not exists community_replies_user_idx
  on public.community_replies (user_id, created_at desc);

alter table public.community_replies enable row level security;

drop policy if exists "community_replies_select_all" on public.community_replies;
create policy "community_replies_select_all"
  on public.community_replies for select
  to anon, authenticated
  using (true);

drop policy if exists "community_replies_insert_own" on public.community_replies;
create policy "community_replies_insert_own"
  on public.community_replies for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "community_replies_delete_own" on public.community_replies;
create policy "community_replies_delete_own"
  on public.community_replies for delete
  to authenticated
  using (auth.uid() = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community',
  'community',
  true,
  4194304,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "community_public_read" on storage.objects;
create policy "community_public_read"
  on storage.objects for select
  to public
  using (bucket_id = 'community');

drop policy if exists "community_insert_own" on storage.objects;
create policy "community_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'community'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "community_update_own" on storage.objects;
create policy "community_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'community'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'community'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "community_delete_own" on storage.objects;
create policy "community_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'community'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  begin
    delete from storage.objects
    where bucket_id = 'avatars'
      and name like uid::text || '/%';
  exception
    when others then
      null;
  end;

  begin
    delete from storage.objects
    where bucket_id = 'community'
      and name like uid::text || '/%';
  exception
    when others then
      null;
  end;

  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
grant execute on function public.delete_own_account() to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.community_posts;
  exception
    when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.community_replies;
  exception
    when duplicate_object then null;
  end;
end $$;
