-- Effort shared board (Postgres / Supabase).
-- Tables live in a private schema with row security on and no policies, so the
-- public key in config.js can read or write nothing directly. Phones only call
-- the public.effort_* functions, and each one checks the phone's private token.
-- No invite code or key belongs in this file.

create schema if not exists effort;
revoke all on schema effort from public;

create table effort.boards (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{8,}$'),
  created_at timestamptz not null default now()
);
create table effort.members (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references effort.boards on delete cascade,
  name text not null check (char_length(name) between 1 and 14),
  look jsonb not null,
  created_at timestamptz not null default now()
);
create unique index members_name on effort.members (board_id, lower(name));
create table effort.phones (
  token_hash bytea primary key,
  member_id uuid not null references effort.members on delete cascade,
  created_at timestamptz not null default now()
);
create index phones_member on effort.phones (member_id);
create table effort.statuses (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null unique references effort.members on delete cascade,
  body text not null check (char_length(body) between 1 and 80),
  activity text not null check (activity in ('gaming','around','food','watching')),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at)
);
create table effort.answers (
  status_id uuid not null references effort.statuses on delete cascade,
  member_id uuid not null references effort.members on delete cascade,
  kind text not null check (kind in ('join','like','next')),
  answered_at timestamptz not null default now(),
  primary key (status_id, member_id)
);
create index answers_member on effort.answers (member_id);

alter table effort.boards enable row level security;
alter table effort.members enable row level security;
alter table effort.phones enable row level security;
alter table effort.statuses enable row level security;
alter table effort.answers enable row level security;

-- Which member is this phone? null if unknown.
create function effort.who(p_token text) returns effort.members
language sql stable set search_path = '' as $$
  select m from effort.phones p join effort.members m on m.id = p.member_id
  where p.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'));
$$;

-- Only known-shaped values are stored, because friends' phones draw them.
create function effort.clean_look(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'shape', case when p->>'shape' ~ '^[a-z]{1,12}$' then p->>'shape' else 'round' end,
    'extra', case when p->>'extra' ~ '^[a-z]{1,12}$' then p->>'extra' else 'none' end,
    'color', case when p->>'color' ~ '^#[0-9a-f]{6}$' then p->>'color' else '#ff6b12' end);
$$;

create function effort.ms(t timestamptz) returns bigint
language sql immutable set search_path = '' as $$ select floor(extract(epoch from t) * 1000)::bigint $$;

-- Everything one member may see. Never says who has not answered.
create function effort.view(me effort.members) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'me', jsonb_build_object('name', me.name) || me.look,
    'roster', coalesce((select jsonb_agg(jsonb_build_object('name', m.name) || m.look order by lower(m.name))
      from effort.members m where m.board_id = me.board_id and m.id <> me.id), '[]'),
    'statuses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'mine', s.member_id = me.id, 'name', m.name, 'text', s.body, 'activity', s.activity,
        'startAt', effort.ms(s.start_at), 'endAt', effort.ms(s.end_at),
        'answers', coalesce((select jsonb_agg(jsonb_build_object('name', am.name, 'kind', a.kind, 'mine', am.id = me.id) order by a.answered_at)
          from effort.answers a join effort.members am on am.id = a.member_id where a.status_id = s.id), '[]')) order by s.start_at)
      from effort.statuses s join effort.members m on m.id = s.member_id
      where m.board_id = me.board_id and s.end_at > now()), '[]'));
$$;

create function public.effort_join(p_code text, p_name text, p_look jsonb, p_claim boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b uuid; me effort.members; t text; n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  select id into b from effort.boards where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if b is null then return '{"ok":false,"reason":"code"}'; end if;
  if char_length(n) not between 1 and 14 or lower(n) = 'you' or n ~ '[[:cntrl:]]' then return '{"ok":false,"reason":"name"}'; end if;
  perform 1 from effort.boards where id = b for update;  -- one join at a time
  select * into me from effort.members where board_id = b and lower(name) = lower(n);
  if me.id is not null and not coalesce(p_claim, false) then return '{"ok":false,"reason":"taken"}'; end if;
  if me.id is null then
    if (select count(*) from effort.members where board_id = b) >= 40 then return '{"ok":false,"reason":"full"}'; end if;
    insert into effort.members (board_id, name, look) values (b, n, effort.clean_look(p_look)) returning * into me;
  end if;
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into effort.phones (token_hash, member_id) values (sha256(convert_to(t, 'UTF8')), me.id);
  return effort.view(me) || jsonb_build_object('token', t);
end $$;

create function public.effort_board(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  return effort.view(me);
end $$;

create function public.effort_post(p_token text, p_text text, p_activity text, p_start bigint, p_end bigint) returns jsonb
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
  return effort.view(me);
end $$;

create function public.effort_end(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  delete from effort.statuses where member_id = me.id;
  return effort.view(me);
end $$;

create function public.effort_answer(p_token text, p_status uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  if p_kind is null then
    delete from effort.answers where status_id = p_status and member_id = me.id;
  elsif p_kind in ('join','like','next') then
    insert into effort.answers (status_id, member_id, kind)
      select s.id, me.id, p_kind from effort.statuses s join effort.members m on m.id = s.member_id
      where s.id = p_status and m.board_id = me.board_id and m.id <> me.id and s.end_at > now()
      for key share of s
      on conflict (status_id, member_id) do update set kind = excluded.kind, answered_at = now();
  end if;
  return effort.view(me);
end $$;

create function public.effort_look(p_token text, p_look jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  if me.id is null then return '{"ok":false,"reason":"signed_out"}'; end if;
  update effort.members set look = effort.clean_look(p_look) where id = me.id returning * into me;
  return effort.view(me);
end $$;

create function public.effort_leave(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token);
begin
  delete from effort.members where id = me.id;
  return '{"ok":false,"reason":"signed_out"}';
end $$;

revoke all on all functions in schema effort from public;
do $$ declare f text; begin
  foreach f in array array['effort_join(text,text,jsonb,boolean)','effort_board(text)','effort_post(text,text,text,bigint,bigint)',
    'effort_end(text)','effort_answer(text,uuid,text)','effort_look(text,jsonb)','effort_leave(text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon';
  end loop;
end $$;
