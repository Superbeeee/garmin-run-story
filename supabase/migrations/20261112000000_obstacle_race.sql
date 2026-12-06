-- 活動專區第二個遊戲：障礙賽跑
--
-- 每支手機各自跑自己的比賽（跳躍與碰撞在手機本地判定），賽道由 races.seed 產生，所有人相同。
-- 資料表：
--   races         場次：代碼、狀態、賽道種子、起跑時間
--   race_players  參加者與完賽時間
--
-- 流程：主持人 create_race(代碼) → 玩家 join_race(代碼) → 主持人 start_race（幾秒後起跑，讓大家倒數）
--       → 玩家跑完 submit_race_result(毫秒) → 主持人 finish_race
-- 跑到哪裡用 Realtime broadcast 傳給主持畫面，不經過資料庫。

create table public.races (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Z0-9]{2,12}$'),
  status text not null default 'waiting' check (status in ('waiting', 'running', 'finished')),
  seed integer not null default floor(random() * 2147483647)::integer,
  starts_at timestamptz,
  created_at timestamptz not null default now()
);
-- 進行中的場次代碼不可重複
create unique index races_active_code_key on public.races (code) where status <> 'finished';

alter table public.races enable row level security;
revoke all on public.races from anon, authenticated;
grant select on public.races to authenticated;
create policy "登入者可讀障礙賽場次" on public.races for select to authenticated using (true);

create table public.race_players (
  race_id uuid not null references public.races (id) on delete cascade,
  player_id uuid not null references public.players (id) on delete cascade,
  joined_at timestamptz not null default now(),
  finish_ms integer,
  primary key (race_id, player_id)
);
alter table public.race_players enable row level security;
revoke all on public.race_players from anon, authenticated;
grant select on public.race_players to authenticated;
create policy "登入者可讀障礙賽參加者" on public.race_players for select to authenticated using (true);

-- 主持畫面與手機透過 Realtime 收到場次狀態、新加入的人與完賽成績
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.races, public.race_players;
  end if;
end;
$$;

-- ---------- 玩家 ----------
create or replace function public.join_race(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid := public.my_player_id();
  v_race uuid;
begin
  select r.id into v_race from public.races r
  where r.code = upper(btrim(p_code)) and r.status <> 'finished';
  if v_race is null then
    raise exception 'game_not_found' using errcode = 'P0001';
  end if;
  insert into public.race_players (race_id, player_id) values (v_race, v_player)
  on conflict do nothing;
  return v_race;
end;
$$;

-- 送出完賽時間（手機計時）。只記第一次；不能比伺服器上實際經過的時間多太多，
-- 也不能比全程加速還快（前端 race.ts 的 MIN_FINISH_MS 約 28.8 秒，這裡取 28000）。
create or replace function public.submit_race_result(p_race uuid, p_ms integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid := public.my_player_id();
  r public.races;
begin
  -- 與 finish_race 的 update 互斥：結束後就不再寫入
  select * into r from public.races where id = p_race for share;
  if r.id is null or r.status <> 'running' or r.starts_at is null then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_ms < 28000 or p_ms > extract(epoch from (now() - r.starts_at)) * 1000 + 3000 then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.race_players rp where rp.race_id = p_race and rp.player_id = v_player) then
    raise exception 'not_joined' using errcode = 'P0001';
  end if;
  update public.race_players set finish_ms = p_ms
  where race_id = p_race and player_id = v_player and finish_ms is null;
end;
$$;

-- 所有參加者與成績：完賽的依時間排名（同時間同名次），沒跑完的排後面
create or replace function public.race_results(p_race uuid)
returns table (player_id uuid, name text, avatar jsonb, finish_ms integer, rank integer)
language sql
stable
security definer
set search_path = ''
as $$
  select rp.player_id, p.name, p.avatar, rp.finish_ms,
    case when rp.finish_ms is null then null
      else (rank() over (partition by (rp.finish_ms is null) order by rp.finish_ms))::integer end
  from public.race_players rp
  join public.players p on p.id = rp.player_id
  where rp.race_id = p_race
  order by rp.finish_ms nulls last, rp.joined_at
$$;

-- ---------- 主持人 ----------
create or replace function public.create_race(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(p_code));
  v_id uuid;
begin
  perform public.require_admin();
  if v_code !~ '^[A-Z0-9]{2,12}$' then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  -- 玩家用同一個欄位輸入代碼，不能跟進行中的搶答場次撞號
  if exists (select 1 from public.games g where g.code = v_code and g.status <> 'finished') then
    raise exception 'code_taken' using errcode = 'P0001';
  end if;
  insert into public.races (code) values (v_code) returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'code_taken' using errcode = 'P0001';
end;
$$;

-- 搶答場次也不能跟進行中的障礙賽撞號（同一個代碼欄位），其餘與 quiz_game 的版本相同
create or replace function public.create_game(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(p_code));
  v_ids uuid[];
  v_id uuid;
begin
  perform public.require_admin();
  if v_code !~ '^[A-Z0-9]{2,12}$' then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.races r where r.code = v_code and r.status <> 'finished') then
    raise exception 'code_taken' using errcode = 'P0001';
  end if;
  select array_agg(q.id order by q.position, q.created_at) into v_ids from public.quiz_questions q;
  if v_ids is null then
    raise exception 'no_questions' using errcode = 'P0001';
  end if;
  insert into public.games (code, question_ids) values (v_code, v_ids) returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'code_taken' using errcode = 'P0001';
end;
$$;

-- 開始比賽：4 秒後起跑，讓所有手機一起倒數
create or replace function public.start_race(p_race uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  perform public.require_admin();
  select r.status into v_status from public.races r where r.id = p_race for update;
  if v_status is distinct from 'waiting' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update public.races set status = 'running', starts_at = now() + interval '4 seconds' where id = p_race;
end;
$$;

create or replace function public.finish_race(p_race uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.races set status = 'finished' where id = p_race;
end;
$$;

-- 只能刪已結束的場次；race_players 以 on delete cascade 一併刪除
create or replace function public.delete_race(p_race uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  perform public.require_admin();
  select r.status into v_status from public.races r where r.id = p_race for update;
  if v_status is null then
    raise exception 'game_not_found' using errcode = 'P0001';
  end if;
  if v_status <> 'finished' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  delete from public.races where id = p_race;
end;
$$;

-- ---------- 權限 ----------
revoke all on function public.join_race(text) from public;
revoke all on function public.submit_race_result(uuid, integer) from public;
revoke all on function public.race_results(uuid) from public;
revoke all on function public.create_race(text) from public;
revoke all on function public.start_race(uuid) from public;
revoke all on function public.finish_race(uuid) from public;
revoke all on function public.delete_race(uuid) from public;
revoke execute on function public.join_race(text) from anon;
revoke execute on function public.submit_race_result(uuid, integer) from anon;
revoke execute on function public.race_results(uuid) from anon;
revoke execute on function public.create_race(text) from anon;
revoke execute on function public.start_race(uuid) from anon;
revoke execute on function public.finish_race(uuid) from anon;
revoke execute on function public.delete_race(uuid) from anon;
grant execute on function public.join_race(text) to authenticated;
grant execute on function public.submit_race_result(uuid, integer) to authenticated;
grant execute on function public.race_results(uuid) to authenticated;
grant execute on function public.create_race(text) to authenticated;
grant execute on function public.start_race(uuid) to authenticated;
grant execute on function public.finish_race(uuid) to authenticated;
grant execute on function public.delete_race(uuid) to authenticated;
