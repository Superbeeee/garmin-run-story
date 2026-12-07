-- 搶答跑位：練習題（讓大家先熟悉操作，不計分）
--
-- 題庫可以把題目標成練習題；建立場次時練習題一律排在最前面，
-- 場次記下有幾題練習題（practice_count），q_index 小於它的就是練習題，排名不算這些題。
-- 另外新增 question_results 讓主持畫面公布時直接拿到每個人這題的對錯。

alter table public.quiz_questions add column practice boolean not null default false;
alter table public.games add column practice_count integer not null default 0;

-- 練習題排最前面；至少要有一題正式題。其餘與 obstacle_race 裡的版本相同
create or replace function public.create_game(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(p_code));
  v_ids uuid[];
  v_practice integer;
  v_id uuid;
begin
  perform public.require_admin();
  if v_code !~ '^[A-Z0-9]{2,12}$' then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.races r where r.code = v_code and r.status <> 'finished') then
    raise exception 'code_taken' using errcode = 'P0001';
  end if;
  select array_agg(q.id order by q.practice desc, q.position, q.created_at), count(*) filter (where q.practice)
  into v_ids, v_practice
  from public.quiz_questions q;
  if v_ids is null or v_practice >= array_length(v_ids, 1) then
    raise exception 'no_questions' using errcode = 'P0001';
  end if;
  insert into public.games (code, question_ids, practice_count) values (v_code, v_ids, v_practice) returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'code_taken' using errcode = 'P0001';
end;
$$;

-- 排名：只計已公布的正式題；同分同名次
create or replace function public.game_leaderboard(p_game uuid)
returns table (player_id uuid, name text, avatar jsonb, score integer, rank integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.player_id, p.name, p.avatar, s.score, (rank() over (order by s.score desc))::integer
  from (
    select gp.player_id, gp.joined_at,
      count(*) filter (where a.correct and a.q_index >= g.practice_count)::integer as score
    from public.game_players gp
    join public.games g on g.id = gp.game_id
    left join public.game_answers a on a.game_id = gp.game_id and a.player_id = gp.player_id
    where gp.game_id = p_game
    group by gp.player_id, gp.joined_at
  ) s
  join public.players p on p.id = s.player_id
  order by s.score desc, s.joined_at
$$;

-- 主持人：某一題（已公布）每個人答對與否；沒作答的人不在結果裡
create or replace function public.question_results(p_game uuid, p_index integer)
returns table (player_id uuid, correct boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return query
  select a.player_id, coalesce(a.correct, false)
  from public.game_answers a
  join public.games g on g.id = a.game_id
  where a.game_id = p_game and a.q_index = p_index
    and (p_index < g.q_index or (p_index = g.q_index and g.status in ('reveal', 'finished')));
end;
$$;

revoke all on function public.question_results(uuid, integer) from public;
revoke execute on function public.question_results(uuid, integer) from anon;
grant execute on function public.question_results(uuid, integer) to authenticated;
