import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { useProfiles, byId } from '../../lib/queries';
import { canApprove, isFinanceApprover } from '../../lib/roles';
import { HR_LETTER_TYPES, HrLetter, HrLetterStatus, HrLetterType, hrLetterBadgeCls } from '../../lib/hr';
import { fmtDate } from '../../lib/format';
import { EmptyState, ErrorNote, Field, Loading, Modal, PrimaryButton, inputCls } from '../../components/ui';

function StatusBadge({ status }: { status: HrLetterStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-block text-xs font-medium rounded-full px-2.5 py-0.5 ${hrLetterBadgeCls(status)}`}>
      {t(`hrl.status.${status}`)}
    </span>
  );
}

export default function Letters() {
  const { t, i18n } = useTranslation();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const { data: profiles } = useProfiles();
  const profileMap = byId(profiles);
  const ar = i18n.language === 'ar';

  const [creating, setCreating] = useState(false);
  const [letterType, setLetterType] = useState<HrLetterType>('salary');
  const [addressedTo, setAddressedTo] = useState('');
  const [details, setDetails] = useState('');
  const [deciding, setDeciding] = useState<{ req: HrLetter; approve: boolean } | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);

  const finance = isFinanceApprover(profile);
  const isHr = profile?.role === 'hr' || canApprove(profile);

  const { data: requests, isLoading } = useQuery({
    queryKey: ['hr_letters'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('hr_letters').select('*')
        .order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return data as HrLetter[];
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('hr_letters').insert({
        letter_type: letterType,
        addressed_to: addressedTo.trim() || null,
        details: details.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hr_letters'] });
      setCreating(false); setLetterType('salary'); setAddressedTo(''); setDetails('');
    },
  });

  const decide = useMutation({
    mutationFn: async ({ req, approve }: { req: HrLetter; approve: boolean }) => {
      const { error } = await supabase.rpc('decide_hr_letter', {
        p_letter_id: req.id,
        p_approve: approve,
        p_comment: comment || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hr_letters'] });
      setDeciding(null); setComment(''); setError(null);
    },
    onError: () => setError(t('common.error')),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('hr_letters').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hr_letters'] }),
  });

  function onCreate(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  function name(id: string | null) {
    if (!id) return '—';
    const p = profileMap[id];
    return p ? (ar && p.full_name_ar ? p.full_name_ar : p.full_name) : '—';
  }

  if (isLoading) return <Loading />;

  const all = requests ?? [];
  const mine = all.filter((r) => r.requester_id === profile?.id);
  const financeQueue = finance ? all.filter((r) => r.status === 'pending_finance') : [];
  const hrQueue = isHr ? all.filter((r) => r.status === 'pending_hr') : [];

  function table(rows: HrLetter[], queue: 'finance' | 'hr' | null, emptyHint: string) {
    return (
      <div className="bg-white rounded-lg border overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-gray-50">
              <th className="px-4 py-2.5 text-start font-semibold">{t('hrl.letter')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('users.name')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('common.date')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('po.statusLabel')}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {!rows.length && <tr><td colSpan={5}><EmptyState hint={emptyHint} /></td></tr>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5 font-medium">
                  {t(`hrl.types.${r.letter_type}`)}
                  {r.addressed_to && (
                    <div className="text-xs text-gray-500 font-normal">{t('hrl.addressedTo')}: {r.addressed_to}</div>
                  )}
                  {r.details && <div className="text-xs text-gray-500 font-normal">{r.details}</div>}
                  {r.finance_comment && (
                    <div className="text-xs text-gray-500 font-normal">{t('oreq.financeNote')}: {r.finance_comment}</div>
                  )}
                  {r.done_comment && (
                    <div className="text-xs text-gray-500 font-normal">{t('hr.comment')}: {r.done_comment}</div>
                  )}
                </td>
                <td className="px-4 py-2.5">{name(r.requester_id)}</td>
                <td className="px-4 py-2.5">{fmtDate(r.created_at)}</td>
                <td className="px-4 py-2.5"><StatusBadge status={r.status} /></td>
                <td className="px-4 py-2.5 text-end">
                  {queue ? (
                    <div className="flex gap-2 justify-end">
                      <button
                        className="text-sm text-gray-600 border rounded px-3 py-1.5"
                        onClick={() => { setComment(''); setError(null); setDeciding({ req: r, approve: false }); }}
                      >
                        {t('counts.reject')}
                      </button>
                      <PrimaryButton onClick={() => { setComment(''); setError(null); setDeciding({ req: r, approve: true }); }}>
                        {queue === 'finance' ? t('counts.approve') : t('hrl.markDone')}
                      </PrimaryButton>
                    </div>
                  ) : (
                    r.requester_id === profile?.id && r.status === 'pending_finance' && (
                      <button
                        className="text-gray-400 text-sm hover:text-brand-red"
                        onClick={() => window.confirm(t('hr.confirmCancel')) && remove.mutate(r.id)}
                      >
                        {t('common.cancel')}
                      </button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-5xl">
      <p className="text-sm text-gray-500">{t('hrl.hint')}</p>

      {finance && (
        <div>
          <h2 className="font-semibold text-sm mb-2">{t('hrl.financeQueue')} ({financeQueue.length})</h2>
          {table(financeQueue, 'finance', t('oreq.noneWaiting'))}
        </div>
      )}

      {isHr && (
        <div>
          <h2 className="font-semibold text-sm mb-2">{t('hrl.hrQueue')} ({hrQueue.length})</h2>
          {table(hrQueue, 'hr', t('oreq.noneWaiting'))}
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-semibold text-sm">{t('hrl.mine')}</h2>
          <PrimaryButton onClick={() => setCreating(true)}>{t('hrl.new')}</PrimaryButton>
        </div>
        {table(mine, null, t('hrl.noneMine'))}
      </div>

      {creating && (
        <Modal title={t('hrl.new')} onClose={() => setCreating(false)}>
          <form onSubmit={onCreate} className="space-y-3">
            <Field label={t('hrl.letter')}>
              <select className={inputCls} value={letterType} onChange={(e) => setLetterType(e.target.value as HrLetterType)}>
                {HR_LETTER_TYPES.map((lt) => <option key={lt} value={lt}>{t(`hrl.types.${lt}`)}</option>)}
              </select>
            </Field>
            <Field label={t('hrl.addressedTo')}>
              <input
                className={inputCls} value={addressedTo}
                placeholder={t('hrl.addressedToPh')}
                onChange={(e) => setAddressedTo(e.target.value)}
              />
            </Field>
            <Field label={t('hrl.details')}>
              <textarea className={inputCls} rows={2} value={details} onChange={(e) => setDetails(e.target.value)} />
            </Field>
            {create.isError && <ErrorNote message={t('common.error')} />}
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
          title={
            deciding.approve
              ? deciding.req.status === 'pending_hr' ? t('hrl.markDone') : t('counts.approve')
              : t('counts.reject')
          }
          onClose={() => setDeciding(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              {name(deciding.req.requester_id)} · {t(`hrl.types.${deciding.req.letter_type}`)}
              {deciding.req.addressed_to && <> · {deciding.req.addressed_to}</>}
            </p>
            {deciding.req.status === 'pending_finance' && deciding.approve && (
              <p className="text-sm">{t('hrl.financeQuestion')}</p>
            )}
            {deciding.req.status === 'pending_hr' && deciding.approve && (
              <p className="text-sm">{t('hrl.doneQuestion')}</p>
            )}
            <Field label={t('hr.comment')}>
              <textarea className={inputCls} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            {error && <ErrorNote message={error} />}
            <div className="flex justify-end gap-2">
              <button className="text-sm text-gray-500 px-3" onClick={() => setDeciding(null)}>
                {t('common.cancel')}
              </button>
              <PrimaryButton disabled={decide.isPending} onClick={() => decide.mutate(deciding)}>
                {deciding.approve
                  ? deciding.req.status === 'pending_hr' ? t('hrl.markDone') : t('counts.approve')
                  : t('counts.reject')}
              </PrimaryButton>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
