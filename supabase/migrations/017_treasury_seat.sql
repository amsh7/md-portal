-- ============================================================
-- MD Portal — Migration 017: treasury seat (Mohamed Eid)
-- (decided 01/12/2026)
--
-- The treasury is Mohamed Eid's responsibility (Warehouses &
-- Treasury Manager). The MONEY check on office-supply requests
-- moves from Bahaa to him, so Bahaa isn't busied with it.
-- Bahaa (Finance & Administrative Manager) keeps the HR-letters
-- first sign-off (administrative, not money). Both are single
-- seats; GM/VP can always act at any step.
-- Idempotent: safe to run repeatedly in Supabase SQL Editor.
-- ============================================================

-- ---------- 1. The treasury flag (single seat) ----------
alter table profiles     add column if not exists is_treasury_approver boolean not null default false;
alter table invite_codes add column if not exists is_treasury_approver boolean not null default false;

create unique index if not exists profiles_one_treasury_approver
  on profiles ((true)) where is_treasury_approver;

create or replace function public.is_treasury()
returns boolean language sql stable security definer set search_path = public
as $$
  select public.can_approve()
      or coalesce((select is_treasury_approver from profiles where id = auth.uid()), false);
$$;

-- Only admin may change the flags (extends the guard).
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    if new.role is distinct from old.role
       or new.active is distinct from old.active
       or new.department is distinct from old.department
       or new.job_title is distinct from old.job_title
       or new.is_approver is distinct from old.is_approver
       or new.is_finance_approver is distinct from old.is_finance_approver
       or new.is_treasury_approver is distinct from old.is_treasury_approver then
      raise exception 'Only admin can change role, job title, department, approver flags or active status';
    end if;
  end if;
  return new;
end;
$$;

-- ---------- 2. Invites: guard BOTH single seats ----------
create or replace function public.guard_invite_finance_seat()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.is_finance_approver then
    if exists (select 1 from profiles where is_finance_approver)
       or exists (select 1 from invite_codes
                   where is_finance_approver and used_by is null and code <> new.code) then
      raise exception 'Finance seat already taken — only one Finance & Administrative Manager can exist';
    end if;
  end if;
  if new.is_treasury_approver then
    if exists (select 1 from profiles where is_treasury_approver)
       or exists (select 1 from invite_codes
                   where is_treasury_approver and used_by is null and code <> new.code) then
      raise exception 'Treasury seat already taken — only one treasury approver can exist';
    end if;
  end if;
  return new;
end;
$$;

-- Signup handler: copy all three flags from the invite onto the profile.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(new.raw_user_meta_data->>'invite_code', '')));
  v_inv invite_codes%rowtype;
  v_dept department_t;
begin
  if v_code <> '' then
    select * into v_inv from invite_codes
      where code = v_code and used_by is null
      for update;
    if not found then
      raise exception 'Invalid or already-used invite code';
    end if;

    if v_inv.department is not null
       and v_inv.department = any (enum_range(null::department_t)::text[]) then
      v_dept := v_inv.department::department_t;
    end if;

    insert into public.profiles (id, full_name, role, department, job_title,
                                 is_approver, is_finance_approver, is_treasury_approver)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
      v_inv.role,
      v_dept,
      v_inv.job_title,
      coalesce(v_inv.is_approver, false),
      coalesce(v_inv.is_finance_approver, false),
      coalesce(v_inv.is_treasury_approver, false)
    );

    update invite_codes
      set used_by = new.id, used_at = now()
      where code = v_inv.code;
  elsif new.email_confirmed_at is not null then
    insert into public.profiles (id, full_name)
    values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)));
  else
    raise exception 'Sign-up requires an invite code';
  end if;
  return new;
end;
$$;

-- ---------- 3. Office requests: money check moves to treasury ----------
drop policy if exists oreq_select on office_requests;
create policy oreq_select on office_requests for select to authenticated
  using (requester_id = auth.uid() or public.can_approve() or public.is_treasury());

create or replace function public.decide_office_request(
  p_request_id uuid,
  p_approve boolean,
  p_comment text default null
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_req office_requests%rowtype;
begin
  select * into v_req from office_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found';
  end if;

  if v_req.status = 'pending_finance' then
    if not public.is_treasury() then
      raise exception 'This step is the money check — only the treasury (Warehouses & Treasury Manager), GM or VP can decide it';
    end if;
    update office_requests
       set status = case when p_approve then 'pending_approval' else 'rejected' end,
           finance_by = auth.uid(), finance_at = now(), finance_comment = p_comment
     where id = p_request_id;
  elsif v_req.status = 'pending_approval' then
    if not public.can_approve() then
      raise exception 'Only the GM or an approver (VP) can give the final approval';
    end if;
    update office_requests
       set status = case when p_approve then 'approved' else 'rejected' end,
           decided_by = auth.uid(), decided_at = now(), decided_comment = p_comment
     where id = p_request_id;
  else
    raise exception 'This request was already decided';
  end if;
end;
$$;

-- ---------- 4. HR letters: clearer message (Bahaa keeps this step) ----------
create or replace function public.decide_hr_letter(
  p_letter_id uuid,
  p_approve boolean,
  p_comment text default null
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_l hr_letters%rowtype;
begin
  select * into v_l from hr_letters where id = p_letter_id for update;
  if not found then
    raise exception 'Request not found';
  end if;

  if v_l.status = 'pending_finance' then
    if not public.is_finance() then
      raise exception 'This step is for the Finance & Administrative Manager (or GM/VP)';
    end if;
    update hr_letters
       set status = case when p_approve then 'pending_hr' else 'rejected' end,
           finance_by = auth.uid(), finance_at = now(), finance_comment = p_comment
     where id = p_letter_id;
  elsif v_l.status = 'pending_hr' then
    if not (public.my_role() = 'hr' or public.can_approve()) then
      raise exception 'Only HR (or the GM/VP) can complete this request';
    end if;
    update hr_letters
       set status = case when p_approve then 'done' else 'rejected' end,
           done_by = auth.uid(), done_at = now(), done_comment = p_comment
     where id = p_letter_id;
  else
    raise exception 'This request was already completed';
  end if;
end;
$$;

notify pgrst, 'reload schema';

-- ---------- Confirmation (you should see one row, ALL FOUR true) ----------
select
  exists (select 1 from information_schema.columns
          where table_name = 'profiles' and column_name = 'is_treasury_approver') as treasury_flag_added,
  exists (select 1 from pg_indexes
          where indexname = 'profiles_one_treasury_approver')                     as only_one_treasury_seat,
  (select position('is_treasury' in prosrc) > 0 from pg_proc
    where proname = 'decide_office_request')                                      as office_money_check_moved,
  (select position('is_treasury_approver' in prosrc) > 0 from pg_proc
    where proname = 'handle_new_user')                                            as signup_copies_treasury_flag;
