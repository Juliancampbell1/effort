-- Notes on "next time", and phone notifications. Run after schema.sql.
-- Needs the pg_net extension, and the sender in db/push/index.ts deployed as "push".
-- The notification private key is made by the sender on its first run and only
-- ever lives in effort.settings. It never belongs in this file.

alter table effort.answers add column note text check (char_length(note) between 1 and 60);
alter table effort.phones add column push jsonb;
alter table effort.members add column pinged_at timestamptz;

create table effort.settings (name text primary key, value jsonb not null);
create table effort.outbox (
  id uuid primary key default gen_random_uuid(),
  targets uuid[] not null,
  message jsonb not null,
  created_at timestamptz not null default now()
);
alter table effort.settings enable row level security;
alter table effort.outbox enable row level security;

-- Only the real notification services, so this can't be aimed at anything else.
create function effort.push_ok(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(p) < 1000 and p ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/', false);
$$;

-- Leave a one-time slip for the sender. A failed notification never blocks a post.
create function effort.ping(p_to uuid[], p_message jsonb) returns void
language plpgsql set search_path = '' as $$
declare slip uuid; url text;
begin
  if not exists (select 1 from effort.phones where member_id = any(p_to) and push is not null) then return; end if;
  select value #>> '{}' into url from effort.settings where name = 'sender';
  if url is null then return; end if;
  delete from effort.outbox where created_at < now() - interval '1 hour';
  insert into effort.outbox (targets, message) values (p_to, p_message) returning id into slip;
  perform net.http_post(url := url, body := jsonb_build_object('id', slip));
exception when others then raise warning 'effort ping: %', sqlerrm;
end $$;

create or replace function effort.view(me effort.members) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'me', jsonb_build_object('name', me.name) || me.look,
    'pushKey', (select value ->> 'public' from effort.settings where name = 'vapid'),
    'roster', coalesce((select jsonb_agg(jsonb_build_object('name', m.name) || m.look order by lower(m.name))
      from effort.members m where m.board_id = me.board_id and m.id <> me.id), '[]'),
    'statuses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'mine', s.member_id = me.id, 'name', m.name, 'text', s.body, 'activity', s.activity,
        'startAt', effort.ms(s.start_at), 'endAt', effort.ms(s.end_at),
        'answers', coalesce((select jsonb_agg(jsonb_build_object('name', am.name, 'kind', a.kind, 'note', a.note, 'mine', am.id = me.id) order by a.answered_at)
          from effort.answers a join effort.members am on am.id = a.member_id where a.status_id = s.id), '[]')) order by s.start_at)
      from effort.statuses s join effort.members m on m.id = s.member_id
      where m.board_id = me.board_id and s.end_at > now()), '[]'));
$$;

create or replace function public.effort_post(p_token text, p_text text, p_activity text, p_start bigint, p_end bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); s timestamptz := to_timestamp(p_start / 1000.0); e timestamptz := to_timestamp(p_end / 1000.0);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if e <= now() or e > now() + interval '24 hours' or s >= e or btrim(coalesce(p_text, '')) = '' then
    return effort.view(me) || '{"ok":false,"reason":"time"}';
  end if;
  -- Yesterday leaves no trace: clear expired posts for this board, and my old one.
  delete from effort.statuses x using effort.members m
    where m.id = x.member_id and m.board_id = me.board_id and (x.end_at <= now() or x.member_id = me.id);
  insert into effort.statuses (member_id, body, activity, start_at, end_at)
    values (me.id, left(btrim(p_text), 80), case when p_activity in ('gaming','food','watching') then p_activity else 'around' end, s, e)
    on conflict (member_id) do update set id = gen_random_uuid(), body = excluded.body, activity = excluded.activity, start_at = excluded.start_at, end_at = excluded.end_at;
  -- Fixing or swapping a post within five minutes updates the notification without another buzz.
  perform effort.ping(array(select id from effort.members where board_id = me.board_id and id <> me.id),
    jsonb_build_object('title', me.name, 'body', case when s > now() + interval '5 minutes' then 'Later tonight: ' else '' end || left(btrim(p_text), 80),
      'tag', 'post-' || me.id, 'silent', coalesce(me.pinged_at > now() - interval '5 minutes', false)));
  update effort.members set pinged_at = now() where id = me.id and coalesce(pinged_at < now() - interval '5 minutes', true);
  return effort.view(me);
end $$;

drop function public.effort_answer(text, uuid, text);
create function public.effort_answer(p_token text, p_status uuid, p_kind text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); st effort.statuses; old effort.answers;
  n text := nullif(btrim(left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 60)), '');
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if p_kind is null then
    delete from effort.answers where status_id = p_status and member_id = me.id;
  elsif p_kind in ('join','like','next') then
    select s.* into st from effort.statuses s join effort.members m on m.id = s.member_id
      where s.id = p_status and m.board_id = me.board_id and m.id <> me.id and s.end_at > now() for key share of s;
    if st.id is null then return effort.view(me); end if;
    if p_kind <> 'next' then n := null; end if;
    select * into old from effort.answers where status_id = st.id and member_id = me.id;
    insert into effort.answers (status_id, member_id, kind, note) values (st.id, me.id, p_kind, n)
      on conflict (status_id, member_id) do update set kind = excluded.kind, note = excluded.note, answered_at = now();
    if p_kind = 'join' and old.kind is distinct from 'join' then
      perform effort.ping(array[st.member_id], jsonb_build_object('title', me.name || ' is in', 'body', st.body, 'tag', 'answer-' || me.id, 'silent', false));
    elsif n is not null and n is distinct from old.note then
      perform effort.ping(array[st.member_id], jsonb_build_object('title', me.name || ': next time', 'body', n, 'tag', 'answer-' || me.id, 'silent', false));
    end if;
  end if;
  return effort.view(me);
end $$;

-- Turn notifications on for this phone, or off with null.
create function public.effort_push(p_token text, p_sub jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); h bytea := sha256(convert_to(coalesce(p_token, ''), 'UTF8')); e text := p_sub ->> 'endpoint';
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if e is null then update effort.phones set push = null where token_hash = h; return effort.view(me); end if;
  if not effort.push_ok(e) or coalesce(p_sub ->> 'p256dh', '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_sub ->> 'auth', '') !~ '^[A-Za-z0-9_-]{16,32}$' then
    return effort.view(me) || '{"ok":false,"reason":"push"}';
  end if;
  update effort.phones set push = null where push ->> 'endpoint' = e and token_hash <> h;
  update effort.phones set push = jsonb_build_object('endpoint', e, 'p256dh', p_sub ->> 'p256dh', 'auth', p_sub ->> 'auth') where token_hash = h;
  return effort.view(me);
end $$;

-- For the sender only: pick up a slip once, keep the key, forget phones that turned notifications off.
create function public.effort_push_claim(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o effort.outbox;
begin
  delete from effort.outbox where id = p_id returning * into o;
  return jsonb_build_object('vapid', (select value from effort.settings where name = 'vapid'), 'message', o.message,
    'phones', coalesce((select jsonb_agg(p.push) from effort.phones p where p.member_id = any(o.targets) and p.push is not null), '[]'));
end $$;
create function public.effort_push_key(p_vapid jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into effort.settings values ('vapid', p_vapid) on conflict (name) do nothing;
$$;
create function public.effort_push_gone(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  update effort.phones set push = null where push ->> 'endpoint' = p_endpoint;
$$;

revoke all on all functions in schema effort from public;
revoke all on function public.effort_answer(text, uuid, text, text), public.effort_push(text, jsonb),
  public.effort_push_claim(uuid), public.effort_push_key(jsonb), public.effort_push_gone(text) from public, anon, authenticated;
grant execute on function public.effort_answer(text, uuid, text, text), public.effort_push(text, jsonb) to anon;
grant execute on function public.effort_push_claim(uuid), public.effort_push_key(jsonb), public.effort_push_gone(text) to service_role;
notify pgrst, 'reload schema';
