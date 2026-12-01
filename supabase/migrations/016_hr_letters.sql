-- ============================================================
-- MD Portal — Migration 016: HR letters & documents
-- (طلب خطابات رسمية أو توثيق — decided 01/12/2026)
--
-- Any employee can request an official HR letter/document, e.g.
-- a salary-breakdown letter (مفردات مرتب) for a bank, or stamping
-- social-insurance papers (التأمينات). Flow:
--   pending_finance  → Bahaa (Finance Manager) approves it first
--   pending_hr       → HR prepares/stamps it, then marks it done
--   done / rejected
-- GM/VP can act at either stage, as with every other approval.
-- Idempotent: safe to run repeatedly in Supabase SQL Editor.
-- ============================================================

create table if not exists hr_letters (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references profiles(id) default auth.uid(),
  letter_type text not null check (letter_type in ('salary', 'employment', 'insurance', 'other')),
  addressed_to text,                 -- الجهة: the bank / authority it goes to
  details text,
  status text not null default 'pending_finance'
    check (status in ('pending_finance', 'pending_hr', 'done', 'rejected')),
  finance_by uuid references profiles(id),
  finance_at timestamptz,
  finance_comment text,
  done_by uuid references profiles(id),
  done_at timestamptz,
  done_comment text,
  created_at timestamptz not null default now()
);

alter table hr_letters enable row level security;

drop policy if exists hrl_select on hr_letters;
create policy hrl_select on hr_letters for select to authenticated
  using (requester_id = auth.uid()
         or public.is_finance()
         or public.my_role() = 'hr'
         or public.can_approve());

drop policy if exists hrl_insert on hr_letters;
create policy hrl_insert on hr_letters for insert to authenticated
  with check (requester_id = auth.uid());

drop policy if exists hrl_delete on hr_letters;
create policy hrl_delete on hr_letters for delete to authenticated
  using ((requester_id = auth.uid() and status = 'pending_finance') or public.is_admin());

-- No direct updates: decisions go through this function only.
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
      raise exception 'This step is for the Finance Manager (or GM/VP)';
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

revoke execute on function public.decide_hr_letter(uuid, boolean, text) from anon;

notify pgrst, 'reload schema';

-- ---------- Confirmation (you should see one row, both true) ----------
select
  exists (select 1 from information_schema.tables
          where table_name = 'hr_letters')                                 as hr_letters_ready,
  exists (select 1 from pg_proc where proname = 'decide_hr_letter')        as letter_flow_ready;
