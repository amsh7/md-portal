import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { useProfiles, byId } from '../../lib/queries';
import { canApprove } from '../../lib/roles';
import { Permit, PermitType, leaveBadgeCls } from '../../lib/hr';
import { fmtDate } from '../../lib/format';
import { EmptyState, ErrorNote, Field, Loading, Modal, PrimaryButton, inputCls } from '../../components/ui';

function PermitBadge({ status }: { status: Permit['status'] }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-block text-xs font-medium rounded-full px-2.5 py-0.5 ${leaveBadgeCls(status)}`}>
      {t(`hr.status.${status}`)}
    </span>
  );
}

function timeRange(p: Permit): string {
  if (p.full_day) return '';
  if (!p.start_time) return '';
  return `${p.start_time.slice(0, 5)}–${p.end_time?.slice(0, 5) ?? ''}`;
}

export default function Permits() {
  const { t, i18n } = useTranslation();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { data: profiles } = useProfiles();
  const profileMap = byId(profiles);
  const ar = i18n.language === 'ar';

  const [creating, setCreating] = useState(false);
  const [type, setType] = useState<PermitType>('personal');
  const [date, setDate] = useState('');
  const [fullDay, setFullDay] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ p: Permit; approve: boolean } | null>(null);
  const [comment, setComment] = useState('');
  const [decideError, setDecideError] = useState<string | null>(null);

  // GM/VP decide everything; a manager (Wael) decides sales reps' rows,
  // which is exactly what RLS lets a manager see beyond their own.
  const decider = canApprove(profile) || profile?.role === 'manager';

  const { data: permits, isLoading } = useQuery({
    queryKey: ['permits'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('permits').select('*')
        .order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return data as Permit[];
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('permits').insert({
        type,
        on_date: date,
        full_day: type === 'mission' ? fullDay : false,
        start_time: type === 'mission' && fullDay ? null : from,
        end_time: type === 'mission' && fullDay ? null : to,
        reason: reason || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['permits'] });
      setCreating(false);
      setType('personal'); setDate(''); setFullDay(false);
      setFrom(''); setTo(''); setReason(''); setFormError(null);
    },
    onError: (err) => {
      const msg = (err as Error).message ?? '';
      if (/monthly limit/i.test(msg)) setFormError(t('permits.limitReached'));
      else if (/2 hours/i.test(msg)) setFormError(t('permits.maxTwoHours'));
      else setFormError(t('common.error'));
    },
  });

  const decide = useMutation({
    mutationFn: async ({ p, approve }: { p: Permit; approve: boolean }) => {
      const { error } = await supabase.rpc('decide_permit', {
        p_permit_id: p.id,
        p_approve: approve,
        p_comment: comment || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['permits'] });
      setDeciding(null); setComment(''); setDecideError(null);
    },
    onError: () => setDecideError(t('common.error')),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('permits').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['permits'] }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!date) return;
    if (type === 'personal' && from && to) {
      const mins = (Number(to.slice(0, 2)) * 60 + Number(to.slice(3, 5)))
        - (Number(from.slice(0, 2)) * 60 + Number(from.slice(3, 5)));
      if (mins <= 0 || mins > 120) {
        setFormError(t('permits.maxTwoHours'));
        return;
      }
    }
    create.mutate();
  }

  if (isLoading) return <Loading />;

  function userName(id: string) {
    const p = profileMap[id];
    return p ? (ar && p.full_name_ar ? p.full_name_ar : p.full_name) : '—';
  }

  const mine = (permits ?? []).filter((p) => p.user_id === profile?.id);
  const queue = decider ? (permits ?? []).filter((p) => p.status === 'pending' && p.user_id !== profile?.id) : [];

  function row(p: Permit, mode: 'mine' | 'queue') {
    return (
      <tr key={p.id}>
        {mode === 'queue' && <td className="px-4 py-2.5 font-medium">{userName(p.user_id)}</td>}
        <td className="px-4 py-2.5">{t(`permits.${p.type}`)}</td>
        <td className="px-4 py-2.5">
          {fmtDate(p.on_date)}
          {p.full_day ? (
            <span className="text-xs text-gray-400"> ({t('permits.fullDay')})</span>
          ) : (
            <span className="text-xs text-gray-400" dir="ltr"> {timeRange(p)}</span>
          )}
          {p.reason && <div className="text-xs text-gray-500">{p.reason}</div>}
          {p.decided_comment && <div className="text-xs text-gray-500">{p.decided_comment}</div>}
        </td>
        <td className="px-4 py-2.5 text-end">
          {mode === 'queue' ? (
            <div className="flex gap-2 justify-end">
              <button
                className="text-sm text-gray-600 border rounded px-3 py-1.5"
                onClick={() => { setComment(''); setDecideError(null); setDeciding({ p, approve: false }); }}
              >
                {t('counts.reject')}
              </button>
              <PrimaryButton onClick={() => { setComment(''); setDecideError(null); setDeciding({ p, approve: true }); }}>
                {t('counts.approve')}
              </PrimaryButton>
            </div>
          ) : (
            <span className="inline-flex items-center gap-2">
              <PermitBadge status={p.status} />
              {p.status === 'pending' && (
                <button
                  className="text-gray-400 text-sm hover:text-brand-red"
                  onClick={() => window.confirm(t('hr.confirmCancel')) && remove.mutate(p.id)}
                >
                  {t('common.cancel')}
                </button>
              )}
            </span>
          )}
        </td>
      </tr>
    );
  }

  return (
    <div className="space-y-5 max-w-4xl">
      {decider && (
        <div>
          <h2 className="font-semibold text-sm mb-2">{t('permits.queueTitle')} ({queue.length})</h2>
          <div className="bg-white rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50">
                  <th className="px-4 py-2.5 text-start font-semibold">{t('users.name')}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('hr.type')}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('common.date')}</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {!queue.length && <tr><td colSpan={4}><EmptyState hint={t('hr.nonePending')} /></td></tr>}
                {queue.map((p) => row(p, 'queue'))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-semibold text-sm">{t('permits.myTitle')}</h2>
          <PrimaryButton onClick={() => setCreating(true)}>{t('permits.newPermit')}</PrimaryButton>
        </div>
        <p className="text-xs text-gray-500 mb-2">{t('permits.limitNote')}</p>
        <div className="bg-white rounded-lg border overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-gray-50">
                <th className="px-4 py-2.5 text-start font-semibold">{t('hr.type')}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t('common.date')}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {!mine.length && <tr><td colSpan={3}><EmptyState hint={t('permits.empty')} /></td></tr>}
              {mine.map((p) => row(p, 'mine'))}
            </tbody>
          </table>
        </div>
      </div>

      {creating && (
        <Modal title={t('permits.newPermit')} onClose={() => setCreating(false)}>
          <form onSubmit={onSubmit} className="space-y-3">
            <Field label={t('hr.type')}>
              <select
                className={inputCls}
                value={type}
                onChange={(e) => { setType(e.target.value as PermitType); setFormError(null); }}
              >
                <option value="personal">{t('permits.personal')}</option>
                <option value="mission">{t('permits.mission')}</option>
              </select>
            </Field>
            {type === 'personal' && <p className="text-xs text-gray-500">{t('permits.limitNote')}</p>}
            <Field label={t('common.date')} required>
              <input type="date" required className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            {type === 'mission' && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={fullDay} onChange={(e) => setFullDay(e.target.checked)} />
                {t('permits.fullDay')}
              </label>
            )}
            {!(type === 'mission' && fullDay) && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('hr.timeFrom')} required>
                  <input type="time" required className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label={t('hr.timeTo')} required>
                  <input type="time" required className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
                </Field>
              </div>
            )}
            <Field label={t('hr.reason')}>
              <textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            {formError && <ErrorNote message={formError} />}
            <div className="flex justify-end gap-2">
              <button type="button" className="text-sm text-gray-500 px-3" onClick={() => setCreating(false)}>
                {t('common.cancel')}
              </button>
              <PrimaryButton type="submit" disabled={create.isPending}>{t('hr.submit')}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}

      {deciding && (
        <Modal
          title={deciding.approve ? t('counts.approve') : t('counts.reject')}
          onClose={() => setDeciding(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              {userName(deciding.p.user_id)} · {t(`permits.${deciding.p.type}`)} · {fmtDate(deciding.p.on_date)}
              {!deciding.p.full_day && <span dir="ltr"> {timeRange(deciding.p)}</span>}
            </p>
            <Field label={t('hr.comment')}>
              <textarea className={inputCls} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            {decideError && <ErrorNote message={decideError} />}
            <div className="flex justify-end gap-2">
              <button className="text-sm text-gray-500 px-3" onClick={() => setDeciding(null)}>
                {t('common.cancel')}
              </button>
              <PrimaryButton disabled={decide.isPending} onClick={() => decide.mutate(deciding)}>
                {deciding.approve ? t('counts.approve') : t('counts.reject')}
              </PrimaryButton>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
