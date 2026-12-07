-- question_results 只回傳已公布的題目
--
-- 原本目前這題只要場次是 finished 就回傳，但作答中直接「結束遊戲」的題目沒有計分（correct 為 null），
-- 會被當成全部答錯。改成看 q_answer：公布時寫入、下一題開始才清掉，有值就代表這題公布過。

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
    and (p_index < g.q_index or (p_index = g.q_index and g.q_answer is not null));
end;
$$;
