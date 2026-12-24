-- From one shared board to friends. Everyone has their own "add me" code, and
-- people only ever see their own friends. No passwords: each phone keeps a private
-- token, and a private code signs you in on a new phone. Run after 004.

create table effort.friends (
  member_id uuid not null references effort.members on delete cascade,
  friend_id uuid not null references effort.members on delete cascade,
  created_at timestamptz not null default now(),
  primary key (member_id, friend_id),
  check (member_id <> friend_id)
);
create index friends_friend on effort.friends (friend_id);
-- Someone you removed can't use your link again. Tapping theirs undoes it.
create table effort.blocks (
  member_id uuid not null references effort.members on delete cascade,
  blocked_id uuid not null references effort.members on delete cascade,
  primary key (member_id, blocked_id)
);
create index blocks_blocked on effort.blocks (blocked_id);
alter table effort.friends enable row level security;
alter table effort.blocks enable row level security;
create index statuses_end on effort.statuses (end_at);

-- Random letters and digits, without the easily confused I, O, 0 and 1.
create function effort.random_code(p_len int) returns text
language plpgsql volatile set search_path = '' as $$
declare a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; r text := ''; i int;
begin
  while char_length(r) < p_len loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    foreach i in array array[0,1,2,3,4,5,10,11,12,13,14,15] loop  -- the fully random bytes
      r := r || substr(a, get_byte(b, i) % 32 + 1, 1);
    end loop;
  end loop;
  return left(r, p_len);
end $$;
create function effort.clean_code(p text) returns text
language sql immutable set search_path = '' as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

alter table effort.members add column code text, add column secret_hash bytea unique;
-- The first person on a board keeps its code as their own link. Everyone there stays friends.
update effort.members m set code = coalesce((select b.code from effort.boards b where b.id = m.board_id
    and m.id = (select x.id from effort.members x where x.board_id = b.id order by x.created_at, x.id limit 1)), effort.random_code(8));
insert into effort.friends (member_id, friend_id)
  select a.id, b.id from effort.members a join effort.members b on b.board_id = a.board_id and b.id <> a.id;
alter table effort.members alter column code set not null, add constraint members_code unique (code),
  add constraint members_code_shape check (code ~ '^[A-Z0-9]{8}$');
alter table effort.members drop column board_id;
drop table effort.boards;

-- My friends. Two with the same alias show as "Sam" and "Sam (2)".
create function effort.mates(p_me uuid) returns table (id uuid, name text, look jsonb)
language sql stable set search_path = '' as $$
  select x.id, x.name || case when x.n > 1 then ' (' || x.n || ')' else '' end, x.look from (
    select m.id, m.name, m.look, row_number() over (partition by lower(m.name) order by f.created_at, m.id) n
    from effort.friends f join effort.members m on m.id = f.friend_id where f.member_id = p_me) x;
$$;

-- Everything one member may see: friends, their posts, and answers from people they know.
-- Never says who has not answered, or that someone they don't know did.
create or replace function effort.view(me effort.members) returns jsonb
language sql stable set search_path = '' as $$
  with mate as materialized (select * from effort.mates(me.id))
  select jsonb_build_object('ok', true, 'me', jsonb_build_object('name', me.name) || me.look, 'code', me.code,
    'pushKey', (select value ->> 'public' from effort.settings where name = 'vapid'),
    'roster', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) || k.look order by lower(k.name)) from mate k), '[]'),
    'statuses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'mine', s.member_id = me.id, 'name', coalesce(k.name, me.name), 'text', s.body, 'activity', s.activity,
        'startAt', effort.ms(s.start_at), 'endAt', effort.ms(s.end_at),
        'answers', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(ak.name, me.name), 'kind', a.kind, 'note', a.note, 'mine', a.member_id = me.id) order by a.answered_at)
          from effort.answers a left join mate ak on ak.id = a.member_id
          where a.status_id = s.id and (ak.id is not null or a.member_id = me.id)), '[]')) order by s.start_at)
      from effort.statuses s left join mate k on k.id = s.member_id
      where (k.id is not null or s.member_id = me.id) and s.end_at > now()), '[]'));
$$;

-- Ended posts are deleted, answers included, whenever anyone's phone next checks in.
create function effort.tidy() returns void
language sql volatile set search_path = '' as $$
  delete from effort.statuses where id in (select id from effort.statuses where end_at <= now() for update skip locked);
$$;

-- Connect the owner of a link with the person who tapped it. Returns null when it worked.
create function effort.befriend(p_host uuid, me effort.members) returns text
language plpgsql set search_path = '' as $$
begin
  if p_host = me.id then return 'self'; end if;
  -- Always lock in the same order, so two people adding each other can't get stuck.
  perform 1 from effort.members where id in (p_host, me.id) order by id for update;
  if exists (select 1 from effort.blocks where member_id = p_host and blocked_id = me.id) then return 'code'; end if;
  if exists (select 1 from effort.friends where member_id = me.id and friend_id = p_host) then return 'already'; end if;
  if (select count(*) from effort.friends where member_id = p_host) >= 60 then return 'full'; end if;
  if (select count(*) from effort.friends where member_id = me.id) >= 60 then return 'mefull'; end if;
  delete from effort.blocks where member_id = me.id and blocked_id = p_host;
  insert into effort.friends (member_id, friend_id) values (p_host, me.id), (me.id, p_host);
  perform effort.ping(array[p_host], jsonb_build_object('title', me.name || ' added you', 'body', 'You''re friends on Effort now.', 'tag', 'friend-' || me.id, 'silent', false));
  return null;
end $$;

create function effort.new_phone(p_member uuid) returns text
language plpgsql set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into effort.phones (token_hash, member_id) values (sha256(convert_to(t, 'UTF8')), p_member);
  return t;
end $$;

-- Whose link is this? Shown before anyone is added.
create function public.effort_peek(p_code text, p_token text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h effort.members; me effort.members := effort.who(p_token);
begin
  select * into h from effort.members where code = effort.clean_code(p_code);
  if h.id is null then return '{"ok":false,"reason":"code"}'; end if;
  return jsonb_build_object('ok', true, 'who', jsonb_build_object('name', h.name) || h.look,
    'already', case when h.id = me.id then 'self' when exists (select 1 from effort.friends where member_id = me.id and friend_id = h.id) then 'already' end);
end $$;

-- New here, through someone's link. The private code is only ever sent this once.
drop function public.effort_join(text, text, jsonb, boolean);
create function public.effort_join(p_code text, p_name text, p_look jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h uuid; me effort.members; why text; k text := effort.random_code(16);
  n text := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[()]', '', 'g'), '\s+', ' ', 'g'));
begin
  select id into h from effort.members where code = effort.clean_code(p_code);
  if h is null then return '{"ok":false,"reason":"code"}'; end if;
  if char_length(n) not between 1 and 14 or lower(n) = 'you' or n ~ '[[:cntrl:]]' then return '{"ok":false,"reason":"name"}'; end if;
  if (select count(*) from effort.friends where member_id = h) >= 60 then return '{"ok":false,"reason":"full"}'; end if;
  insert into effort.members (name, look, code, secret_hash)
    values (n, effort.clean_look(p_look), effort.random_code(8), sha256(convert_to(k, 'UTF8'))) returning * into me;
  why := effort.befriend(h, me);
  if why is not null then delete from effort.members where id = me.id; return jsonb_build_object('ok', false, 'reason', why); end if;
  return effort.view(me) || jsonb_build_object('token', effort.new_phone(me.id), 'secret', k);
end $$;

-- Already here, on a new phone.
create function public.effort_back(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members; k text := effort.clean_code(p_secret);
begin
  select * into me from effort.members where char_length(k) = 16 and secret_hash = sha256(convert_to(k, 'UTF8'));
  if me.id is null then return '{"ok":false,"reason":"secret"}'; end if;
  return effort.view(me) || jsonb_build_object('token', effort.new_phone(me.id), 'secret', k);
end $$;

-- A fresh private code. The old one stops working.
create function public.effort_secret(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); k text := effort.random_code(16);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  update effort.members set secret_hash = sha256(convert_to(k, 'UTF8')) where id = me.id;
  return jsonb_build_object('ok', true, 'secret', k);
end $$;

-- A fresh "add me" link. Friends stay, the old link stops working.
create function public.effort_link(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  update effort.members set code = effort.random_code(8) where id = me.id returning * into me;
  return effort.view(me);
end $$;

create function public.effort_friend(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); h uuid; why text;
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  select id into h from effort.members where code = effort.clean_code(p_code);
  why := case when h is null then 'code' else effort.befriend(h, me) end;
  return effort.view(me) || case when why is null then '{}'::jsonb else jsonb_build_object('ok', false, 'reason', why) end;
end $$;

-- Both sides stop seeing each other, answers included. Nobody is told.
create function public.effort_unfriend(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  perform 1 from effort.members where id in (p_id, me.id) order by id for update;
  delete from effort.friends where (member_id = me.id and friend_id = p_id) or (member_id = p_id and friend_id = me.id);
  if found then
    insert into effort.blocks (member_id, blocked_id) values (me.id, p_id) on conflict do nothing;
    delete from effort.answers a using effort.statuses s where s.id = a.status_id
      and ((s.member_id = me.id and a.member_id = p_id) or (s.member_id = p_id and a.member_id = me.id));
  end if;
  return effort.view(me);
end $$;

create or replace function public.effort_board(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  perform effort.tidy();
  return effort.view(me);
end $$;

create or replace function public.effort_post(p_token text, p_text text, p_activity text, p_start bigint, p_end bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); s timestamptz := to_timestamp(p_start / 1000.0); e timestamptz := to_timestamp(p_end / 1000.0);
  matched uuid[]; msg jsonb;
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if e <= now() or e > now() + interval '24 hours' or s >= e or btrim(coalesce(p_text, '')) = '' then
    return effort.view(me) || '{"ok":false,"reason":"time"}';
  end if;
  perform effort.tidy();
  delete from effort.statuses where member_id = me.id;
  insert into effort.statuses (member_id, body, activity, start_at, end_at)
    values (me.id, left(btrim(p_text), 80), case when p_activity in ('gaming','food','watching') then p_activity else 'around' end, s, e)
    on conflict (member_id) do update set id = gen_random_uuid(), body = excluded.body, activity = excluded.activity, start_at = excluded.start_at, end_at = excluded.end_at;
  -- Fixing or swapping a post within five minutes updates the notification without another buzz.
  msg := jsonb_build_object('title', me.name, 'body', left(btrim(p_text), 80),
    'from', case when s > now() + interval '5 minutes' then effort.ms(s) end, 'til', effort.ms(e),
    'tag', 'post-' || me.id, 'silent', coalesce(me.pinged_at > now() - interval '5 minutes', false));
  -- Friends whose own free time overlaps by ten minutes or more hear "Hey, me too!" in place of the plain one.
  matched := array(select x.member_id from effort.statuses x join effort.friends f on f.friend_id = x.member_id
    where f.member_id = me.id and least(x.end_at, e) - greatest(x.start_at, s, now()) >= interval '10 minutes');
  perform effort.ping(matched, msg || jsonb_build_object('title', 'Hey, me too! ' || me.name || '''s free'));
  perform effort.ping(array(select friend_id from effort.friends where member_id = me.id and friend_id <> all(matched)), msg);
  update effort.members set pinged_at = now() where id = me.id and coalesce(pinged_at < now() - interval '5 minutes', true);
  return effort.view(me);
end $$;

create or replace function public.effort_answer(p_token text, p_status uuid, p_kind text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); st effort.statuses; old effort.answers;
  n text := nullif(btrim(left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 60)), '');
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if p_kind is null then
    delete from effort.answers where status_id = p_status and member_id = me.id;
  elsif p_kind in ('join','like','next') then
    select s.* into st from effort.statuses s join effort.friends f on f.friend_id = s.member_id
      where s.id = p_status and f.member_id = me.id and s.end_at > now() for key share of s;
    if st.id is null then return effort.view(me); end if;
    if p_kind <> 'next' then n := null; end if;
    select * into old from effort.answers where status_id = st.id and member_id = me.id;
    insert into effort.answers (status_id, member_id, kind, note) values (st.id, me.id, p_kind, n)
      on conflict (status_id, member_id) do update set kind = excluded.kind, note = excluded.note, answered_at = now();
    if p_kind = 'join' and old.kind is distinct from 'join' then
      perform effort.ping(array[st.member_id], jsonb_build_object('title', me.name || ' might drop in', 'body', st.body, 'tag', 'answer-' || me.id, 'silent', false));
    elsif n is not null and n is distinct from old.note then
      perform effort.ping(array[st.member_id], jsonb_build_object('title', me.name || ' answered you', 'body', n, 'tag', 'answer-' || me.id, 'silent', false));
    end if;
  end if;
  return effort.view(me);
end $$;

revoke all on all tables in schema effort from public;
revoke all on all functions in schema effort from public;
do $$ declare f text; begin
  foreach f in array array['effort_peek(text,text)','effort_join(text,text,jsonb)','effort_back(text)','effort_secret(text)',
    'effort_link(text)','effort_friend(text,text)','effort_unfriend(text,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to anon';
  end loop;
end $$;
notify pgrst, 'reload schema';
