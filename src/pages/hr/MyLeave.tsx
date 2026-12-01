import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import {
  LEAVE_TYPES, LeaveBalance, LeaveRequest, LeaveStatus, LeaveType,
  addDays, addWorkingDays, isWorkingDay, leaveBadgeCls, leaveDays,
} from '../../lib/hr';
import { fmtDate, fmtQty } from '../../lib/format';
import { EmptyState, ErrorNote, Field, Loading, Modal, PrimaryButton, inputCls } from '../../components/ui';

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-block text-xs font-medium rounded-full px-2.5 py-0.5 ${leaveBadgeCls(status)}`}>
      {t(`hr.status.${status}`)}
    </span>
  );
}

/** Extra notes under a decided sick request: certificate / absence outcome. */
export function SickOutcome({ r }: { r: LeaveRequest }) {
  const { t } = useTranslation();
  if (r.type !== 'sick' || r.status !== 'approved' || r.certificate_accepted == null) return null;
  return (
    <div className="text-xs mt-0.5">
      {r.certificate_accepted ? (
        <span className="text-green-700">{t('hr.certOk')}</span>
      ) : r.absence_days > 0 ? (
        <span className="text-red-600">{t('hr.absenceNote', { n: fmtQty(r.absence_days) })}</span>
      ) : (
        <span className="text-amber-700">{t('hr.fromCasualNote')}</span>
      )}
    </div>
  );
}

const todayIso = () => {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function MyLeave() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const [requesting, setRequesting] = useState(false);
  const [type, setType] = useState<LeaveType>('ordinary');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const year = new Date().getFullYear();

  const { data: balance } = useQuery({
    queryKey: ['leave_balance', profile?.id, year],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('leave_balances').select('*')
        .eq('employee_id', profile!.id).eq('year', year).maybeSingle();
      if (error) throw error;
      return (data ?? {
        employee_id: profile!.id, year,
        annual_total: 30, annual_used: 0, casual_total: 7, casual_used: 0,
        sick_total: 7, sick_used: 0,
      }) as LeaveBalance;
    },
  });

  const { data: requests, isLoading } = useQuery({
    queryKey: ['my_leave', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('leave_requests').select('*')
        .eq('employee_id', profile!.id)
        .order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      return data as LeaveRequest[];
    },
  });

  const isAnnual = type === 'annual';
  const inAdvance = type === 'annual' || type === 'ordinary';
  // Annual = one continuous week: the end date is computed, never typed.
  const annualEnd = isAnnual && start ? addWorkingDays(start, 4) : '';

  const submit = useMutation({
    mutationFn: async () => {
      let attachment_path: string | null = null;
      if (file) {
        const path = `${profile!.id}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, '_')}`;
        const { error: upErr } = await supabase.storage.from('leave-docs').upload(path, file);
        if (upErr) throw upErr;
        attachment_path = path;
      }
      const { error } = await supabase.from('leave_requests').insert({
        type,
        start_date: start,
        end_date: isAnnual ? annualEnd : halfDay ? start : end,
        half_day: isAnnual ? false : halfDay,
        reason: reason || null,
        attachment_path,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['my_leave'] });
      setRequesting(false);
      setType('ordinary'); setStart(''); setEnd(''); setHalfDay(false);
      setReason(''); setFile(null); setFormError(null);
    },
    onError: (err) => {
      const msg = (err as Error).message ?? '';
      if (/advance/i.test(msg)) setFormError(t('hr.advanceError'));
      else if (/already requested this year|already approved/i.test(msg)) setFormError(t('hr.annualOnce'));
      else if (/continuous week/i.test(msg)) setFormError(t('hr.annualShape'));
      else setFormError(t('common.error'));
    },
  });

  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('leave_requests').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['my_leave'] }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!start) return;
    if (isAnnual && !isWorkingDay(new Date(`${start}T00:00:00`))) {
      setFormError(t('hr.annualStartWorkday'));
      return;
    }
    if (isAnnual || halfDay || end) submit.mutate();
  }

  if (isLoading) return <Loading />;

  // ?? defaults guard against a balance row created before migration 015.
  const ordinaryTotal = balance?.annual_total ?? 30;
  const ordinaryLeft = balance ? ordinaryTotal - (balance.annual_used ?? 0) : null;
  const casualTotal = balance?.casual_total ?? 7;
  const casualLeft = balance ? casualTotal - (balance.casual_used ?? 0) : null;

  const typeHints: Partial<Record<LeaveType, string>> = {
    ordinary: t('hr.hintOrdinary'),
    annual: t('hr.hintAnnual'),
    casual: t('hr.hintCasual'),
    sick: t('hr.hintSick'),
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-lg border p-4">
          <p className="text-xs text-gray-500">{t('hr.ordinaryBalance')}</p>
          <p className="text-2xl font-bold">
            {ordinaryLeft != null ? fmtQty(ordinaryLeft) : '—'}
            <span className="text-sm font-normal text-gray-400"> / {balance ? fmtQty(ordinaryTotal) : '—'}</span>
          </p>
          <p className="text-[11px] text-gray-400 mt-1">{t('hr.ordinaryIncludesAnnual')}</p>
        </div>
        <div className="bg-white rounded-lg border p-4">
          <p className="text-xs text-gray-500">{t('hr.casualBalance')}</p>
          <p className="text-2xl font-bold">
            {casualLeft != null ? fmtQty(casualLeft) : '—'}
            <span className="text-sm font-normal text-gray-400"> / {balance ? fmtQty(casualTotal) : '—'}</span>
          </p>
          <p className="text-[11px] text-gray-400 mt-1">{t('hr.casualBacksSick')}</p>
        </div>
      </div>

      <div className="flex justify-end">
        <PrimaryButton onClick={() => setRequesting(true)}>{t('hr.newRequest')}</PrimaryButton>
      </div>

      <div className="bg-white rounded-lg border overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-gray-50">
              <th className="px-4 py-2.5 text-start font-semibold">{t('hr.type')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('hr.dates')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('hr.days')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('po.statusLabel')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {!requests?.length && (
              <tr><td colSpan={5}><EmptyState hint={t('hr.empty')} /></td></tr>
            )}
            {requests?.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5">{t(`hr.types.${r.type}`)}</td>
                <td className="px-4 py-2.5">
                  {fmtDate(r.start_date)}{r.start_date !== r.end_date && <> – {fmtDate(r.end_date)}</>}
                  {r.half_day && <span className="text-xs text-gray-400"> ({t('hr.halfDay')})</span>}
                  {r.type === 'permission' && r.start_time && (
                    <span className="text-xs text-gray-400" dir="ltr"> {r.start_time.slice(0, 5)}–{r.end_time?.slice(0, 5)}</span>
                  )}
                  {r.review_comment && <div className="text-xs text-gray-500">{r.review_comment}</div>}
                  <SickOutcome r={r} />
                </td>
                <td className="px-4 py-2.5 text-end">{r.type === 'permission' ? '—' : fmtQty(leaveDays(r))}</td>
                <td className="px-4 py-2.5"><LeaveStatusBadge status={r.status} /></td>
                <td className="px-4 py-2.5 text-end">
                  {r.status === 'pending' && (
                    <button
                      className="text-gray-400 text-sm hover:text-brand-red"
                      onClick={() => window.confirm(t('hr.confirmCancel')) && cancel.mutate(r.id)}
                    >
                      {t('common.cancel')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {requesting && (
        <Modal title={t('hr.newRequest')} onClose={() => setRequesting(false)}>
          <form onSubmit={onSubmit} className="space-y-3">
            <Field label={t('hr.type')}>
              <select
                className={inputCls}
                value={type}
                onChange={(e) => { setType(e.target.value as LeaveType); setFormError(null); setHalfDay(false); }}
              >
                {LEAVE_TYPES.map((lt) => <option key={lt} value={lt}>{t(`hr.types.${lt}`)}</option>)}
              </select>
            </Field>
            {typeHints[type] && <p className="text-xs text-gray-500">{typeHints[type]}</p>}
            {!isAnnual && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={halfDay} onChange={(e) => setHalfDay(e.target.checked)} />
                {t('hr.halfDay')}
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={halfDay && !isAnnual ? t('common.date') : t('hr.from')} required>
                <input
                  type="date" required className={inputCls} value={start}
                  min={inAdvance ? addDays(todayIso(), 1) : undefined}
                  onChange={(e) => { setStart(e.target.value); setFormError(null); }}
                />
              </Field>
              {isAnnual ? (
                <Field label={t('hr.to')}>
                  <input type="date" disabled className={inputCls} value={annualEnd} />
                </Field>
              ) : !halfDay && (
                <Field label={t('hr.to')} required>
                  <input type="date" required min={start} className={inputCls} value={end} onChange={(e) => setEnd(e.target.value)} />
                </Field>
              )}
            </div>
            <Field label={t('hr.reason')}>
              <textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Field label={type === 'sick' ? t('hr.attachmentSick') : t('hr.attachment')}>
              <input
                type="file"
                className="text-sm"
                accept="image/*,.pdf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            {(formError || submit.isError) && <ErrorNote message={formError ?? t('common.error')} />}
            <div className="flex justify-end gap-2">
              <button type="button" className="text-sm text-gray-500 px-3" onClick={() => setRequesting(false)}>
                {t('common.cancel')}
              </button>
              <PrimaryButton type="submit" disabled={submit.isPending}>{t('hr.submit')}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
