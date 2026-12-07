-- 報名與修改造型的開關
--
-- app_settings 只有一列：registration_open（開放新報名）、editing_open（開放修改名字與造型）。
-- 任何人都能讀（報名頁要知道是否已截止）；只有主持人能改。
-- 關掉之後 register_player／update_player 直接拒絕；主持人在後台改名不受影響。

create table public.app_settings (
  id integer primary key default 1 check (id = 1),
  registration_open boolean not null default true,
  editing_open boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select on public.app_settings to anon, authenticated;
create policy "任何人可讀報名開關" on public.app_settings for select to anon, authenticated using (true);

create or replace function public.set_app_settings(p_registration_open boolean, p_editing_open boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  update public.app_settings
  set registration_open = p_registration_open, editing_open = p_editing_open, updated_at = now()
  where id = 1;
end;
$$;
revoke all on function public.set_app_settings(boolean, boolean) from public;
revoke execute on function public.set_app_settings(boolean, boolean) from anon;
grant execute on function public.set_app_settings(boolean, boolean) to authenticated;

-- 報名：截止後拒絕，其餘與 google_auth 的版本相同
create or replace function public.register_player(p_name text, p_avatar jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_uid();
  v_name text := public.normalize_player_name(p_name);
  v_id uuid;
  v_constraint text;
begin
  if not (select s.registration_open from public.app_settings s where s.id = 1) then
    raise exception 'registration_closed' using errcode = 'P0001';
  end if;
  if char_length(v_name) not between 1 and 20 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if not public.is_valid_avatar(p_avatar) then
    raise exception 'invalid_avatar' using errcode = 'P0001';
  end if;

  insert into public.players (name, avatar, user_id)
  values (v_name, p_avatar, v_uid)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'players_user_id_key' then
      raise exception 'already_registered' using errcode = 'P0001';
    end if;
    raise exception 'name_taken' using errcode = 'P0001';
end;
$$;

-- 修改名字與造型：鎖定後拒絕，其餘與 google_auth 的版本相同
create or replace function public.update_player(p_name text, p_avatar jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_uid();
  v_name text := public.normalize_player_name(p_name);
begin
  if not (select s.editing_open from public.app_settings s where s.id = 1) then
    raise exception 'editing_closed' using errcode = 'P0001';
  end if;
  if char_length(v_name) not between 1 and 20 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if not public.is_valid_avatar(p_avatar) then
    raise exception 'invalid_avatar' using errcode = 'P0001';
  end if;

  update public.players p
  set name = v_name, avatar = p_avatar, updated_at = now()
  where p.user_id = v_uid;

  if not found then
    raise exception 'not_registered' using errcode = 'P0001';
  end if;
exception
  when unique_violation then
    raise exception 'name_taken' using errcode = 'P0001';
end;
$$;
