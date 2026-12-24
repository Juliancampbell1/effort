-- When two people's free times overlap, say so. Run after 003.

create or replace function public.effort_post(p_token text, p_text text, p_activity text, p_start bigint, p_end bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me effort.members := effort.who(p_token); s timestamptz := to_timestamp(p_start / 1000.0); e timestamptz := to_timestamp(p_end / 1000.0);
  matched uuid[]; msg jsonb;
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
  msg := jsonb_build_object('title', me.name, 'body', left(btrim(p_text), 80),
    'from', case when s > now() + interval '5 minutes' then effort.ms(s) end, 'til', effort.ms(e),
    'tag', 'post-' || me.id, 'silent', coalesce(me.pinged_at > now() - interval '5 minutes', false));
  -- Friends whose own free time overlaps by ten minutes or more hear "Hey, me too!" in place of the plain one.
  matched := array(select x.member_id from effort.statuses x join effort.members m on m.id = x.member_id
    where m.board_id = me.board_id and m.id <> me.id and least(x.end_at, e) - greatest(x.start_at, s, now()) >= interval '10 minutes');
  perform effort.ping(matched, msg || jsonb_build_object('title', 'Hey, me too! ' || me.name || '''s free'));
  perform effort.ping(array(select id from effort.members where board_id = me.board_id and id <> me.id and id <> all(matched)), msg);
  update effort.members set pinged_at = now() where id = me.id and coalesce(pinged_at < now() - interval '5 minutes', true);
  return effort.view(me);
end $$;
