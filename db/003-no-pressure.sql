-- Nobody commits to anything: "join" is stored as before but means "maybe I'll drop
-- in". Post notifications carry the times, and each phone writes them in its own
-- time zone ("free til 9:30 PM"). Run after 002.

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
    jsonb_build_object('title', me.name, 'body', left(btrim(p_text), 80),
      'from', case when s > now() + interval '5 minutes' then effort.ms(s) end, 'til', effort.ms(e),
      'tag', 'post-' || me.id, 'silent', coalesce(me.pinged_at > now() - interval '5 minutes', false)));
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
    select s.* into st from effort.statuses s join effort.members m on m.id = s.member_id
      where s.id = p_status and m.board_id = me.board_id and m.id <> me.id and s.end_at > now() for key share of s;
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
