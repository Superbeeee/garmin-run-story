-- 搶答跑位：依難度給分
--
-- 每題有分數（1～5，預設 1）。開始一題時把分數公開在 games.q_points（題目旁顯示「2 分」），
-- 公布時把這題的得分寫進 game_answers.points（之後改題庫的分數不影響已經玩過的場次）。
-- 建立場次時記下正式題的總分 total_points，排名顯示「得分 / 滿分」。
-- 舊場次的作答沒有 points：答對算 1 分，跟原本一樣。

alter table public.quiz_questions add column points smallint not null default 1 check (points between 1 and 5);
alter table public.games add column q_points smallint;
alter table public.games add column total_points integer not null default 0;
alter table public.game_answers add column points smallint;

-- 舊場次的滿分＝正式題數（每題 1 分）
update public.games set total_points = greatest(0, coalesce(array_length(question_ids, 1), 0) - practice_count);

-- 多記下正式題總分，其餘與 quiz_practice 的版本相同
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
  v_total integer;
  v_id uuid;
begin
  perform public.require_admin();
  if v_code !~ '^[A-Z0-9]{2,12}$' then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.races r where r.code = v_code and r.status <> 'finished') then
    raise exception 'code_taken' using errcode = 'P0001';
  end if;
  select array_agg(q.id order by q.practice desc, q.position, q.created_at),
    count(*) filter (where q.practice),
    coalesce(sum(q.points) filter (where not q.practice), 0)
  into v_ids, v_practice, v_total
  from public.quiz_questions q;
  if v_ids is null or v_practice >= array_length(v_ids, 1) then
    raise exception 'no_questions' using errcode = 'P0001';
  end if;
  insert into public.games (code, question_ids, practice_count, total_points)
  values (v_code, v_ids, v_practice, v_total) returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'code_taken' using errcode = 'P0001';
end;
$$;

-- 開始下一題時一併公開這題的分數
create or replace function public.next_question(p_game uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  q public.quiz_questions;
begin
  perform public.require_admin();
  select * into g from public.games where id = p_game for update;
  if g.id is null or g.status not in ('waiting', 'reveal') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if g.q_index + 1 >= array_length(g.question_ids, 1) then
    update public.games set status = 'finished' where id = p_game;
    return;
  end if;
  select * into q from public.quiz_questions where id = g.question_ids[g.q_index + 2];
  if q.id is null then
    raise exception 'question_missing' using errcode = 'P0001';
  end if;
  update public.games
  set status = 'question', q_index = g.q_index + 1, q_prompt = q.prompt, q_choices = q.choices,
      q_ends_at = now() + make_interval(secs => q.seconds), q_answer = null, q_points = q.points
  where id = p_game;
end;
$$;

-- 公布答案並計分：答對得這題的分數
create or replace function public.reveal_question(p_game uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  v_answer smallint;
  v_points smallint;
begin
  perform public.require_admin();
  select * into g from public.games where id = p_game for update;
  if g.id is null or g.status <> 'question' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  select q.answer, q.points into v_answer, v_points from public.quiz_questions q where q.id = g.question_ids[g.q_index + 1];
  if v_answer is null then
    raise exception 'question_missing' using errcode = 'P0001';
  end if;
  -- 以開始這題時公開的分數為準（中途改題庫不影響）
  v_points := coalesce(g.q_points, v_points, 1);
  update public.game_answers
  set correct = (choice = v_answer), points = case when choice = v_answer then v_points else 0 end
  where game_id = p_game and q_index = g.q_index;
  update public.games
  set status = 'reveal', q_answer = v_answer, q_ends_at = least(q_ends_at, now())
  where id = p_game;
end;
$$;

-- 排名：正式題的得分加總；同分同名次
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
      coalesce(sum(coalesce(a.points, case when a.correct then 1 else 0 end)) filter (where a.q_index >= g.practice_count), 0)::integer as score
    from public.game_players gp
    join public.games g on g.id = gp.game_id
    left join public.game_answers a on a.game_id = gp.game_id and a.player_id = gp.player_id
    where gp.game_id = p_game
    group by gp.player_id, gp.joined_at
  ) s
  join public.players p on p.id = s.player_id
  order by s.score desc, s.joined_at
$$;
