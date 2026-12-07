-- 接力抽禮物：指定第一位
--
-- 主持人可以把某個人設為「第一位」（例如搶答冠軍）；還沒抽出任何人時，拉桿一定抽到這個人，
-- 拉霸動畫照跑，看起來跟一般抽籤一樣。之後照常隨機。同時只能指定一個人。
-- 被排除或已經抽過的話就不算，照常隨機。

alter table public.draw_entries add column first_pick boolean not null default false;
create unique index draw_entries_one_first_pick on public.draw_entries (first_pick) where first_pick;

-- 回傳多了 first_pick，要先刪掉再建（回傳欄位不同不能 create or replace）
drop function public.draw_pool();
create function public.draw_pool()
returns table (id uuid, player_id uuid, name text, avatar jsonb, excluded boolean, draw_order integer, first_pick boolean)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  perform public.draw_sync();
  return query
    select e.id, e.player_id, coalesce(p.name, e.manual_name), p.avatar, e.excluded, e.draw_order, e.first_pick
    from public.draw_entries e
    left join public.players p on p.id = e.player_id
    order by e.draw_order nulls last, coalesce(p.created_at, e.created_at);
end;
$$;
revoke all on function public.draw_pool() from public;
revoke execute on function public.draw_pool() from anon;
grant execute on function public.draw_pool() to authenticated;

-- 指定第一位；p_entry 為 null 時取消
create or replace function public.draw_set_first(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.draw_entries set first_pick = false where first_pick;
  if p_entry is not null then
    update public.draw_entries set first_pick = true where id = p_entry;
  end if;
end;
$$;
revoke all on function public.draw_set_first(uuid) from public;
revoke execute on function public.draw_set_first(uuid) from anon;
grant execute on function public.draw_set_first(uuid) to authenticated;

-- 還沒抽出任何人時優先抽指定的第一位，其餘與 gift_draw 的版本相同
create or replace function public.draw_next(p_spin_ms integer default 6000)
returns table (id uuid, player_id uuid, name text, avatar jsonb, draw_order integer, reveal_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.draw_entries;
  v_order integer;
  v_name text;
  v_avatar jsonb;
  v_reveal timestamptz := now() + make_interval(secs => least(greatest(p_spin_ms, 0), 20000) / 1000.0);
begin
  perform public.require_admin();
  perform public.draw_sync();
  -- 同時按兩次也只會一個一個抽
  lock table public.draw_entries in share row exclusive mode;
  if not exists (select 1 from public.draw_entries e where e.draw_order is not null) then
    select * into v_entry from public.draw_entries e
    where e.first_pick and not e.excluded and e.draw_order is null;
  end if;
  if v_entry.id is null then
    select * into v_entry from public.draw_entries e
    where not e.excluded and e.draw_order is null
    order by random() limit 1;
  end if;
  if v_entry.id is null then
    raise exception 'pool_empty' using errcode = 'P0001';
  end if;
  select coalesce(max(e.draw_order), 0) + 1 into v_order from public.draw_entries e;
  update public.draw_entries set draw_order = v_order, drawn_at = now() where draw_entries.id = v_entry.id;
  select coalesce(p.name, v_entry.manual_name), p.avatar into v_name, v_avatar
  from (select 1) x left join public.players p on p.id = v_entry.player_id;
  update public.draw_state
  set seq = seq + 1, entry_id = v_entry.id, player_id = v_entry.player_id, name = v_name, avatar = v_avatar,
      draw_order = v_order, reveal_at = v_reveal
  where draw_state.id = 1;
  return query select v_entry.id, v_entry.player_id, v_name, v_avatar, v_order, v_reveal;
end;
$$;
