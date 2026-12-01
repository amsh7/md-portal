-- ============================================================
-- MD Portal — Migration 015: leave restructure + missions/permissions
-- (decided 01/12/2026)
--
-- Leaves (HR → My leave) become exactly:
--   ordinary  اعتيادية   30 days/year, in advance, Fri/Sat don't count
--   annual    سنوية      ONE continuous week (5 working days) per year,
--                        in advance, taken FROM the same 30 days
--   casual    عارضة      7 days/year, separate balance, same-day allowed
--   sick      مرضية      held for approval: stamped certificate → free;
--                        no certificate → from casual days; beyond that → absence (غياب)
--
-- Missions (مأموريات) and Personal permissions (أذونات شخصية, max 2h,
-- max 2/month) move OUT of leaves into their own `permits` table
-- (Attendance → Missions & permissions). Approval: GM/VP; for sales
-- reps a manager (Wael) may also decide.
--
-- Idempotent: safe to run repeatedly in Supabase SQL Editor.
-- ============================================================

set local check_function_bodies = off;

-- ---------- 1. New leave type + columns ----------
alter type leave_type add value if not exists 'ordinary';

alter table leave_balances
  add column if not exists casual_total numeric(5,1) not null default 7,
  add column if not exists casual_used  numeric(5,1) not null default 0;

alter table leave_requests
  add column if not exists certificate_accepted boolean,
  add column if not exists absence_days numeric(5,1) not null default 0;

-- Working days = Sun..Thu (Fri=5, Sat=6 are the weekend).
create or replace function public.working_days(d1 date, d2 date)
returns numeric language sql immutable
as $$
  select coalesce(count(*), 0)::numeric
  from generate_series(d1, d2, interval '1 day') g
  where extract(dow from g) not in (5, 6);
$$;

-- ---------- 2. Request rules (checked when the employee submits) ----------
create or replace function public.guard_leave_request()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.type in ('personal', 'permission', 'mission', 'unpaid') then
    raise exception 'This type moved to Attendance → Missions & permissions';
  end if;

  if new.type in ('annual', 'ordinary')
     and new.start_date <= current_date
     and not public.is_admin() then
    raise exception 'Annual and ordinary leave must be requested in advance (start date after today)';
  end if;

  if new.type = 'annual' then
    if new.half_day then
      raise exception 'Annual leave is a full continuous week';
    end if;
    if public.working_days(new.start_date, new.end_date) <> 5
       or extract(dow from new.start_date) in (5, 6)
       or extract(dow from new.end_date) in (5, 6) then
      raise exception 'Annual leave must be exactly one continuous week (5 working days, Sun–Thu)';
    end if;
    if exists (select 1 from leave_requests
                where employee_id = new.employee_id
                  and type = 'annual'
                  and status <> 'rejected'
                  and id is distinct from new.id
                  and extract(year from start_date) = extract(year from new.start_date)) then
      raise exception 'Annual leave (the one week) was already requested this year';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_leave_request on leave_requests;
create trigger trg_guard_leave_request
  before insert on leave_requests
  for each row execute function public.guard_leave_request();

-- ---------- 3. Leave decision (the ONLY path that touches balances) ----------
drop function if exists public.decide_leave(uuid, boolean, text);

create or replace function public.decide_leave(
  p_request_id uuid,
  p_approve boolean,
  p_comment text default null,
  p_certificate boolean default null  -- sick only: stamped doctor's note provided?
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_req leave_requests%rowtype;
  v_days numeric;
  v_year int;
  v_total numeric;
  v_used numeric;
  v_take numeric;
  v_absence numeric := 0;
begin
  if not (public.my_role() = 'hr' or public.can_approve()) then
    raise exception 'Only HR, the GM or an approver (VP) can decide leave requests';
  end if;

  select * into v_req from leave_requests where id = p_request_id for update;
  if not found then
    raise exception 'Leave request not found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request was already decided';
  end if;

  if not p_approve then
    update leave_requests
      set status = 'rejected', reviewed_by = auth.uid(), review_comment = p_comment
      where id = p_request_id;
    return;
  end if;

  v_days := case when v_req.half_day then 0.5
                 else public.working_days(v_req.start_date, v_req.end_date) end;
  v_year := extract(year from v_req.start_date)::int;

  insert into leave_balances (employee_id, year)
    values (v_req.employee_id, v_year)
    on conflict (employee_id, year) do nothing;

  if v_req.type in ('annual', 'ordinary') then
    if v_req.type = 'annual'
       and exists (select 1 from leave_requests
                    where employee_id = v_req.employee_id and type = 'annual'
                      and status = 'approved' and id <> v_req.id
                      and extract(year from start_date) = v_year) then
      raise exception 'An annual week was already approved for this employee this year';
    end if;
    select annual_total, annual_used into v_total, v_used
      from leave_balances where employee_id = v_req.employee_id and year = v_year for update;
    if v_used + v_days > v_total and not public.can_approve() then
      raise exception 'Exceeds the 30-day balance — only the GM or VP can approve an exception';
    end if;
    update leave_balances set annual_used = annual_used + v_days
      where employee_id = v_req.employee_id and year = v_year;

  elsif v_req.type = 'casual' then
    select casual_total, casual_used into v_total, v_used
      from leave_balances where employee_id = v_req.employee_id and year = v_year for update;
    if v_used + v_days > v_total and not public.can_approve() then
      raise exception 'Exceeds the casual balance — only the GM or VP can approve an exception';
    end if;
    update leave_balances set casual_used = casual_used + v_days
      where employee_id = v_req.employee_id and year = v_year;

  elsif v_req.type = 'sick' then
    if p_certificate is null then
      raise exception 'Say whether a stamped medical certificate was provided';
    end if;
    if not p_certificate then
      select casual_total, casual_used into v_total, v_used
        from leave_balances where employee_id = v_req.employee_id and year = v_year for update;
      v_take := least(v_days, greatest(v_total - v_used, 0));
      v_absence := v_days - v_take;
      update leave_balances set casual_used = casual_used + v_take
        where employee_id = v_req.employee_id and year = v_year;
    end if;
    update leave_requests
      set certificate_accepted = p_certificate, absence_days = v_absence
      where id = p_request_id;
  end if;  -- legacy types (personal/permission/unpaid/mission): no deduction

  update leave_requests
    set status = 'approved', reviewed_by = auth.uid(), review_comment = p_comment
    where id = p_request_id;
end;
$$;
revoke execute on function public.decide_leave(uuid, boolean, text, boolean) from anon;

-- ---------- 4. Missions & personal permissions ----------
create table if not exists permits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) default auth.uid(),
  type text not null check (type in ('mission', 'personal')),
  on_date date not null,
  full_day boolean not null default false,  -- missions only
  start_time time,
  end_time time,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references profiles(id),
  decided_at timestamptz,
  decided_comment text,
  created_at timestamptz not null default now()
);

create or replace function public.guard_permit()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.type = 'personal' then
    new.full_day := false;
    if new.start_time is null or new.end_time is null or new.end_time <= new.start_time then
      raise exception 'Personal permission needs a valid time range';
    end if;
    if new.end_time - new.start_time > interval '2 hours' then
      raise exception 'Personal permission is a maximum of 2 hours';
    end if;
    if (select count(*) from permits
         where user_id = new.user_id and type = 'personal' and status <> 'rejected'
           and date_trunc('month', on_date) = date_trunc('month', new.on_date)) >= 2 then
      raise exception 'Monthly limit reached — maximum 2 personal permissions per month';
    end if;
  elsif not new.full_day then
    if new.start_time is null or new.end_time is null or new.end_time <= new.start_time then
      raise exception 'Mission needs a time range or the full-day tick';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_permit on permits;
create trigger trg_guard_permit
  before insert on permits
  for each row execute function public.guard_permit();

alter table permits enable row level security;

drop policy if exists permits_select on permits;
create policy permits_select on permits for select to authenticated
  using (
    user_id = auth.uid()
    or public.can_approve()
    or public.my_role() = 'hr'
    or (public.is_admin_or_manager()
        and exists (select 1 from profiles rp where rp.id = permits.user_id and rp.role = 'sales_rep'))
  );

drop policy if exists permits_insert on permits;
create policy permits_insert on permits for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists permits_delete on permits;
create policy permits_delete on permits for delete to authenticated
  using ((user_id = auth.uid() and status = 'pending') or public.is_admin());

-- No direct updates: decisions go through this function only.
create or replace function public.decide_permit(
  p_permit_id uuid,
  p_approve boolean,
  p_comment text default null
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_p permits%rowtype;
begin
  select * into v_p from permits where id = p_permit_id for update;
  if not found then
    raise exception 'Not found';
  end if;
  if v_p.status <> 'pending' then
    raise exception 'Already decided';
  end if;

  if not (
    public.can_approve()
    or (public.is_admin_or_manager()
        and exists (select 1 from profiles rp where rp.id = v_p.user_id and rp.role = 'sales_rep'))
  ) then
    raise exception 'Only the GM or VP can decide this (for sales reps, a manager too)';
  end if;

  update permits
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decided_comment = p_comment
   where id = p_permit_id;
end;
$$;
revoke execute on function public.decide_permit(uuid, boolean, text) from anon;

notify pgrst, 'reload schema';

-- ---------- Confirmation (you should see one row, ALL SIX true) ----------
select
  exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
          where t.typname = 'leave_type' and e.enumlabel = 'ordinary')     as ordinary_type_added,
  exists (select 1 from information_schema.columns
          where table_name = 'leave_balances' and column_name = 'casual_total') as casual_balance_added,
  exists (select 1 from information_schema.tables
          where table_name = 'permits')                                    as permits_table_ready,
  (select position('certificate' in prosrc) > 0 from pg_proc
    where proname = 'decide_leave')                                        as sick_certificate_rule,
  exists (select 1 from pg_trigger where tgname = 'trg_guard_permit')      as permit_rules_guarded,
  exists (select 1 from pg_trigger
          where tgname = 'trg_guard_leave_request')                        as leave_rules_guarded;
