'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { Link } from '@/i18n/navigation';
import { REFILL_WARNING_DAYS } from '@/config/refill';
import { refillStatus } from '@/lib/care/refill';
import { deleteVoice, markPlatesSeen, markReactionsSeen, sendProposal, sendReaction, sendSummary, sendVoice, type FamilyState } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import { acceptProposal, declineProposal, mySummary } from '@/lib/family/parent-local';
import type { MonthlySummary } from '@/lib/family/summary';
import { VOICES_CHANGED, deleteVoiceLocal, listVoices, setVoiceActive } from '@/lib/family/voice-local';
import type { GlucoseUnit } from '@/lib/rules/glucose';
import { listPlans } from '@/lib/store/care';
import { ME, type MedicinePlan, type VoiceReminder } from '@/lib/store/db';
import { getSettings } from '@/lib/store/settings';
import MonthlySummaryCard from './MonthlySummaryCard';
import OrderComingSoon from './OrderComingSoon';
import { PlateFeed, ReactionList } from './PlateShare';
import RefillNotices from './RefillNotices';
import { ProposalList, ProposeCard } from './RemoteSetup';
import Feature from './FamilyFeature';
import VoiceList from './VoiceList';
import VoiceRecorder from './VoiceRecorder';

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';

export function useGlucoseUnit(): GlucoseUnit {
  const [unit, setUnit] = useState<GlucoseUnit>('mmol');
  useEffect(() => {
    let alive = true;
    getSettings().then((s) => alive && setUnit(s.glucoseUnit));
    return () => {
      alive = false;
    };
  }, []);
  return unit;
}

function useVoices(): VoiceReminder[] {
  const [voices, setVoices] = useState<VoiceReminder[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => listVoices().then((v) => alive && setVoices(v));
    load();
    window.addEventListener(VOICES_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(VOICES_CHANGED, load);
    };
  }, []);
  return voices;
}

/** Parent's phone (Premium): voice reminders received, refill status, monthly summary to share. */
export function ParentExtras({ state, save }: { state: FamilyState; save: (s: FamilyState) => Promise<void> }) {
  const voices = useVoices();
  const unit = useGlucoseUnit();
  const t = useTranslations('family');
  const [plans, setPlans] = useState<MedicinePlan[]>([]);
  const [summary, setSummary] = useState<MonthlySummary | null>(null);
  const [shared, setShared] = useState<'shared' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const hasMembers = Object.keys(state.members ?? {}).length > 0;

  useEffect(() => {
    let alive = true;
    Promise.all([listPlans(ME), mySummary(state)]).then(([p, s]) => {
      if (!alive) return;
      setPlans(p);
      setSummary(s);
    });
    return () => {
      alive = false;
    };
  }, [state]);

  const counted = plans.map((p) => ({ p, s: refillStatus(p) })).filter((x) => x.s);

  const unseenReactions = (state.reactions ?? []).some((r) => !r.seen);
  useEffect(() => {
    // Opening the family page counts as seeing the plate reactions.
    if (unseenReactions) void save(markReactionsSeen(state));
  }, [unseenReactions, save, state]);

  return (
    <>
      <Feature id="remote">
        <ProposalList
          proposals={state.proposals ?? []}
          plans={plans}
          onAccept={async (pid) => save((await acceptProposal(http, state, pid)).state)}
          onDecline={async (pid) => save(await declineProposal(http, state, pid))}
        />
      </Feature>
      <Feature id="plate">
        <ReactionList reactions={state.reactions ?? []} />
      </Feature>
      <Feature id="voice">
        <VoiceList items={voices} onToggle={(id, a) => void setVoiceActive(id, a)} onDelete={(id) => void deleteVoiceLocal(id)} />
      </Feature>

      <Feature id="refill">
        <section className={card} data-testid="refill-status">
          <h3 className="flex items-center gap-2 font-bold">
            <Icon name="pill" size={20} /> {t('refill.parentTitle')}
          </h3>
          <p className="text-sm text-slate-700">{t('refill.parentIntro', { days: REFILL_WARNING_DAYS })}</p>
          {counted.length === 0 ? (
            <p className="text-slate-700">{t('refill.none')}</p>
          ) : (
            <ul className="space-y-1">
              {counted.map(({ p, s }) => (
                <li key={p.id} data-testid="refill-line" data-low={String(s!.low)} className={s!.low ? 'font-bold text-amber-900' : ''}>
                  {s!.daysLeft === null
                    ? t('refill.pills', {
                        brand: p.brand,
                        strength: p.strength,
                        pills: s!.pillsLeft,
                      })
                    : t('refill.left', {
                        brand: p.brand,
                        strength: p.strength,
                        days: s!.daysLeft,
                      })}
                </li>
              ))}
            </ul>
          )}
          <Link href="/diabetes" className="flex min-h-12 items-center justify-center rounded-xl border-2 border-teal-800 px-4 font-bold text-teal-900">
            {t('refill.openMedicines')}
          </Link>
          {counted.some((x) => x.s!.low) && <OrderComingSoon />}
        </section>
      </Feature>

      {summary && (
        <Feature id="story">
          <MonthlySummaryCard summary={summary} unit={unit} title={t('summary.title')} />
          <p className="text-sm text-slate-700">{t('summary.parentIntro')}</p>
          {hasMembers && (
            <button
              type="button"
              disabled={busy}
              data-testid="summary-share"
              className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60"
              onClick={async () => {
                setBusy(true);
                try {
                  const fresh = await mySummary(state);
                  setSummary(fresh);
                  await save(await sendSummary(http, state, fresh));
                  setShared('shared');
                } catch {
                  setShared('failed');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('summary.share')}
            </button>
          )}
          {shared && (
            <p role="status" data-testid="summary-shared" className={shared === 'shared' ? 'text-green-800' : 'text-red-800'}>
              {t(`summary.${shared}`)}
            </p>
          )}
        </Feature>
      )}
    </>
  );
}

/** Child's phone (Premium): record voice reminders, see refill alerts and the parent's monthly summary. */
export function MemberExtras({ state, save }: { state: FamilyState; save: (s: FamilyState) => Promise<void> }) {
  const t = useTranslations('family.summary');
  const unit = useGlucoseUnit();
  const parent = state.parentLabel ?? '';
  const latest = state.summaries?.[0];
  const unseenPlates = (state.plates ?? []).some((p) => !p.seen);
  useEffect(() => {
    // Opening the family page counts as seeing the shared plates.
    if (unseenPlates) void save(markPlatesSeen(state));
  }, [unseenPlates, save, state]);
  return (
    <>
      <Feature id="plate">
        <PlateFeed
          plates={state.plates ?? []}
          parentLabel={parent}
          onReact={async (sid, emoji, msg) => save(await sendReaction(http, state, sid, emoji, msg))}
        />
      </Feature>
      <Feature id="remote">
        <ProposeCard
          parentLabel={parent}
          meds={state.meds ?? []}
          sent={state.sentProposals ?? []}
          onSend={async (body, label) => save(await sendProposal(http, state, body, label))}
        />
      </Feature>
      <Feature id="voice">
        <VoiceRecorder
          parentLabel={parent}
          sent={state.sentVoices}
          onSend={async (v) => save(await sendVoice(http, state, v))}
          onRemove={async (rid) => save(await deleteVoice(http, state, rid))}
        />
      </Feature>
      <Feature id="refill">
        <RefillNotices notices={state.refills ?? []} parentLabel={parent} />
      </Feature>
      <Feature id="story">
        {latest ? (
          <MonthlySummaryCard summary={latest} unit={unit} title={t('memberTitle', { parent })} />
        ) : (
          <p className="text-slate-700" data-testid="summary-none">
            {t('noneYet', { parent })}
          </p>
        )}
      </Feature>
    </>
  );
}
