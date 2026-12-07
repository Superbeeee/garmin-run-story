-- 第三個遊戲：狂點衝刺賽
--
-- 沿用障礙賽的場次表與流程（代碼、加入、倒數起跑、完賽時間、排名），只多一個 kind 區分玩法：
--   obstacle  障礙賽（原本的）
--   sprint    狂點衝刺：手機狂點，點滿 sprint.ts 的 TAPS 下就衝線，比誰最快
-- 點擊次數在手機本地計算，跑到哪裡一樣用 Realtime broadcast 傳給主持畫面。

alter table public.races
  add column kind text not null default 'obstacle' check (kind in ('obstacle', 'sprint'));

-- 建立場次多一個玩法參數（預設障礙賽）；舊的單一參數版本移除，避免 RPC 呼叫時對不到
drop function if exists public.create_race(text);
create or replace function public.create_race(p_code text, p_kind text default 'obstacle')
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
  if p_kind not in ('obstacle', 'sprint') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  -- 玩家用同一個欄位輸入代碼，不能跟進行中的搶答場次撞號
  if exists (select 1 from public.games g where g.code = v_code and g.status <> 'finished') then
    raise exception 'code_taken' using errcode = 'P0001';
  end if;
  insert into public.races (code, kind) values (v_code, p_kind) returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'code_taken' using errcode = 'P0001';
end;
$$;

-- 送出完賽時間：最短時間依玩法不同
--   障礙賽 28000（race.ts 的 MIN_FINISH_MS 約 28.8 秒）
--   衝刺賽 5000（sprint.ts：120 下、每下至少間隔 45ms，約 5.4 秒）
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
  if p_ms < (case r.kind when 'sprint' then 5000 else 28000 end)
     or p_ms > extract(epoch from (now() - r.starts_at)) * 1000 + 3000 then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.race_players rp where rp.race_id = p_race and rp.player_id = v_player) then
    raise exception 'not_joined' using errcode = 'P0001';
  end if;
  update public.race_players set finish_ms = p_ms
  where race_id = p_race and player_id = v_player and finish_ms is null;
end;
$$;

revoke all on function public.create_race(text, text) from public;
revoke execute on function public.create_race(text, text) from anon;
grant execute on function public.create_race(text, text) to authenticated;
