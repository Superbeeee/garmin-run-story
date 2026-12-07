-- 搶答跑位：題目解析
--
-- 題庫每題可以填解析（選填，最多 200 字）。公布答案時才寫進 games.q_explanation，
-- 作答中玩家讀不到（解析常會透露答案）；下一題開始時清掉。

alter table public.quiz_questions add column explanation text check (explanation is null or char_length(explanation) <= 200);
alter table public.games add column q_explanation text;

-- 下一題開始時清掉上一題的解析，其餘與 quiz_points 的版本相同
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
      q_ends_at = now() + make_interval(secs => q.seconds), q_answer = null, q_points = q.points, q_explanation = null
  where id = p_game;
end;
$$;

-- 公布答案時一併公開解析，其餘與 quiz_points 的版本相同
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
  v_explanation text;
begin
  perform public.require_admin();
  select * into g from public.games where id = p_game for update;
  if g.id is null or g.status <> 'question' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  select q.answer, q.points, q.explanation into v_answer, v_points, v_explanation
  from public.quiz_questions q where q.id = g.question_ids[g.q_index + 1];
  if v_answer is null then
    raise exception 'question_missing' using errcode = 'P0001';
  end if;
  -- 以開始這題時公開的分數為準（中途改題庫不影響）
  v_points := coalesce(g.q_points, v_points, 1);
  update public.game_answers
  set correct = (choice = v_answer), points = case when choice = v_answer then v_points else 0 end
  where game_id = p_game and q_index = g.q_index;
  update public.games
  set status = 'reveal', q_answer = v_answer, q_ends_at = least(q_ends_at, now()), q_explanation = nullif(btrim(v_explanation), '')
  where id = p_game;
end;
$$;
