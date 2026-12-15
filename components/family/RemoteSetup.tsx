'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import ReadAloud from '@/components/ReadAloud';
import type { MedOption, PendingProposal, ProposalBody, SentProposal } from '@/lib/family/remote';
import type { MedicinePlan } from '@/lib/store/db';

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';
const input = 'min-h-12 w-full rounded-xl border-2 border-slate-300 px-3';

/** "Brand strength" for a medicine. */
const medLabel = (m: { brand: string; strength: string }) => [m.brand, m.strength].filter(Boolean).join(' ');

/**
 * Child's phone (Premium): propose a reminder time for one of the parent's saved medicines, or simple mode on/off.
 * Nothing changes on the parent's phone until they tap Accept there. The dose text is shown as written; it cannot be
 * edited here.
 */
export function ProposeCard({
  parentLabel,
  meds,
  sent,
  onSend,
}: {
  parentLabel: string;
  meds: MedOption[];
  sent: SentProposal[];
  onSend: (body: ProposalBody, label: string) => Promise<void>;
}) {
  const t = useTranslations('family.remote');
  const [key, setKey] = useState('');
  const [slot, setSlot] = useState(0);
  const [time, setTime] = useState('');
  const [status, setStatus] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  const med = meds.find((m) => m.key === key) ?? null;
  const from = med && med.times.length ? (med.times[Math.min(slot, med.times.length - 1)] ?? null) : null;

  async function send(body: ProposalBody, label: string) {
    setStatus('busy');
    try {
      await onSend(body, label);
      setStatus('sent');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <section className={card} data-testid="remote-propose">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="users" size={20} /> {t('childTitle', { parent: parentLabel })}
      </h3>
      <p className="text-sm text-slate-700">{t('childIntro', { parent: parentLabel })}</p>

      {meds.length === 0 ? (
        <p className="text-slate-700" data-testid="remote-no-meds">
          {t('noMeds', { parent: parentLabel })}
        </p>
      ) : (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="font-semibold">{t('medicine')}</span>
            <select
              data-testid="remote-med"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setSlot(0);
                setStatus('idle');
              }}
              className={input}
            >
              <option value="">{t('pickMedicine')}</option>
              {meds.map((m) => (
                <option key={m.key} value={m.key}>
                  {medLabel(m)}
                </option>
              ))}
            </select>
          </label>
          {med && (
            <>
              <p className="rounded-xl bg-slate-100 p-2 text-sm" data-testid="remote-dose-text">
                {t('doseAsWritten', { dose: med.instructions || '—' })}
              </p>
              {med.times.length > 0 ? (
                <label className="block space-y-1">
                  <span className="font-semibold">{t('whichReminder')}</span>
                  <select data-testid="remote-slot" value={slot} onChange={(e) => setSlot(Number(e.target.value))} className={input}>
                    {med.times.map((tm, i) => (
                      <option key={`${tm}-${i}`} value={i}>
                        {tm}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="text-sm">{t('firstReminder')}</p>
              )}
              <label className="block space-y-1">
                <span className="font-semibold">{t('newTime')}</span>
                <input type="time" data-testid="remote-time" value={time} onChange={(e) => setTime(e.target.value)} className={input} />
              </label>
              <button
                type="button"
                data-testid="remote-send"
                disabled={status === 'busy' || !/^\d{2}:\d{2}$/.test(time) || time === from}
                className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60"
                onClick={() =>
                  send({ kind: 'reminder', medKey: med.key, slot: from ? Math.min(slot, med.times.length - 1) : null, from, time }, medLabel(med))
                }
              >
                {t('send', { parent: parentLabel })}
              </button>
            </>
          )}
        </div>
      )}

      <div className="space-y-2 border-t border-slate-200 pt-3">
        <p className="font-semibold">{t('simpleTitle')}</p>
        <p className="text-sm text-slate-700">{t('simpleHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid="remote-simple-on" disabled={status === 'busy'} className="min-h-12 rounded-xl border-2 border-teal-800 px-2 font-bold text-teal-900" onClick={() => send({ kind: 'simple', on: true }, '')}>
            {t('simpleOn')}
          </button>
          <button type="button" data-testid="remote-simple-off" disabled={status === 'busy'} className="min-h-12 rounded-xl border-2 border-slate-400 px-2 font-bold" onClick={() => send({ kind: 'simple', on: false }, '')}>
            {t('simpleOff')}
          </button>
        </div>
      </div>

      {(status === 'sent' || status === 'failed') && (
        <p role="status" data-testid="remote-status" className={status === 'sent' ? 'text-green-800' : 'text-red-800'}>
          {status === 'sent' ? t('sentWaiting', { parent: parentLabel }) : t('failed')}
        </p>
      )}

      {sent.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="remote-sent">
          {sent.slice(0, 5).map((s) => (
            <li key={s.p.pid} data-testid="remote-sent-item" data-result={s.result ?? 'waiting'}>
              {describe(t, s.p, s.label)} — <span className="font-semibold">{t(`result.${s.result ?? 'waiting'}`)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type T = ReturnType<typeof useTranslations<'family.remote'>>;

function describe(t: T, p: SentProposal['p'], label: string): string {
  if (p.kind === 'simple') return t(p.on ? 'describeSimpleOn' : 'describeSimpleOff');
  return p.from ? t('describeMove', { medicine: label, from: p.from, time: p.time }) : t('describeFirst', { medicine: label, time: p.time });
}

/**
 * Parent's phone: each proposal waits here. Accept applies it on this phone (reminder time only — the dose text is
 * never changed); Decline drops it. Either way the child is told.
 */
export function ProposalList({
  proposals,
  plans,
  onAccept,
  onDecline,
}: {
  proposals: PendingProposal[];
  plans: MedicinePlan[];
  onAccept: (pid: string) => Promise<void>;
  onDecline: (pid: string) => Promise<void>;
}) {
  const t = useTranslations('family.remote');
  const [busy, setBusy] = useState<string | null>(null);
  if (!proposals.length) return null;
  return (
    <section className={card} data-testid="remote-proposals">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="users" size={20} /> {t('parentTitle')}
      </h3>
      <p className="text-sm text-slate-700">{t('parentIntro')}</p>
      <ul className="space-y-3">
        {proposals.map((x) => {
          const plan = x.p.kind === 'reminder' ? plans.find((p) => `plan:${p.id}` === (x.p as { medKey: string }).medKey) : null;
          const text = `${x.fromName}: ${describe(t, x.p, plan ? medLabel(plan) : t('unknownMedicine'))}`;
          return (
            <li key={x.p.pid} className="space-y-2 rounded-xl border-2 border-amber-600 bg-amber-50 p-3" data-testid="remote-proposal" data-kind={x.p.kind}>
              <p className="font-semibold">{text}</p>
              {plan && <p className="text-sm">{t('doseUnchanged', { dose: plan.instructions || '—' })}</p>}
              {x.p.kind === 'reminder' && !plan && <p className="text-sm text-red-800">{t('notSaved')}</p>}
              <ReadAloud text={text} />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="remote-accept"
                  disabled={busy !== null || (x.p.kind === 'reminder' && !plan)}
                  className="min-h-12 rounded-xl bg-teal-800 px-2 font-bold text-white disabled:opacity-60"
                  onClick={async () => {
                    setBusy(x.p.pid);
                    try {
                      await onAccept(x.p.pid);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {t('accept')}
                </button>
                <button
                  type="button"
                  data-testid="remote-decline"
                  disabled={busy !== null}
                  className="min-h-12 rounded-xl border-2 border-slate-500 px-2 font-bold disabled:opacity-60"
                  onClick={async () => {
                    setBusy(x.p.pid);
                    try {
                      await onDecline(x.p.pid);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {t('decline')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
