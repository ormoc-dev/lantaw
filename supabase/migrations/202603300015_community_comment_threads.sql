-- Nested replies on Community comments, plus reactions on comments.

alter table public.community_replies
  add column if not exists parent_id uuid references public.community_replies (id) on delete cascade;

create index if not exists community_replies_parent_idx
  on public.community_replies (parent_id, created_at);

create or replace function public.community_replies_parent_same_post()
returns trigger
language plpgsql
as $$
declare
  parent_post uuid;
  parent_parent uuid;
begin
  if new.parent_id is null then
    return new;
  end if;

  select post_id, parent_id
    into parent_post, parent_parent
  from public.community_replies
  where id = new.parent_id;

  if parent_post is null then
    raise exception 'Parent comment not found';
  end if;
  if parent_post <> new.post_id then
    raise exception 'Reply must belong to the same post';
  end if;
  if parent_parent is not null then
    new.parent_id := parent_parent;
  end if;
  return new;
end;
$$;

drop trigger if exists community_replies_parent_same_post on public.community_replies;
create trigger community_replies_parent_same_post
  before insert or update of parent_id, post_id
  on public.community_replies
  for each row
  execute function public.community_replies_parent_same_post();

create table if not exists public.community_reply_reactions (
  reply_id uuid not null references public.community_replies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'like'
    check (kind in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at timestamptz not null default now(),
  primary key (reply_id, user_id)
);

create index if not exists community_reply_reactions_reply_idx
  on public.community_reply_reactions (reply_id);

alter table public.community_reply_reactions enable row level security;

drop policy if exists "community_reply_reactions_select_all" on public.community_reply_reactions;
create policy "community_reply_reactions_select_all"
  on public.community_reply_reactions for select
  to anon, authenticated
  using (true);

drop policy if exists "community_reply_reactions_insert_own" on public.community_reply_reactions;
create policy "community_reply_reactions_insert_own"
  on public.community_reply_reactions for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "community_reply_reactions_update_own" on public.community_reply_reactions;
create policy "community_reply_reactions_update_own"
  on public.community_reply_reactions for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "community_reply_reactions_delete_own" on public.community_reply_reactions;
create policy "community_reply_reactions_delete_own"
  on public.community_reply_reactions for delete
  to authenticated
  using (auth.uid() = user_id);

do $$
begin
  begin
    alter publication supabase_realtime add table public.community_reply_reactions;
  exception
    when duplicate_object then null;
  end;
end $$;
