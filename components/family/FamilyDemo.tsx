'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { needsRefillAlert, refillStatus } from '@/lib/care/refill';
import { doseTimes } from '@/lib/care/schedule';
import { b64ToBlob } from '@/lib/family/voice-local';
import { buildMonthlySummary, monthStart } from '@/lib/family/summary';
import type { DoseLog, MedicinePlan } from '@/lib/store/db';
import { medOptions, reminderChange } from '@/lib/family/remote';
import {
  alertPayload,
  answerProposal,
  approveDevice,
  createFamily,
  inviteOf,
  joinFamily,
  joinRequests,
  markAlertsSeen,
  poll,
  removeDevice,
  sendAlert,
  sendCheckin,
  sendProposal,
  sendReaction,
  shareMeds,
  sharePlate,
  sendRefill,
  sendSummary,
  sendVoice,
  type AlertEvent,
  type FamilyState,
  type JoinRequest,
} from '@/lib/family/client';
import { MemoryTransport } from '@/lib/family/transport';
import CheckinStatusCard from './CheckinStatusCard';
import FamilyAlertView from './FamilyAlertView';
import { useGlucoseUnit } from './FamilyExtras';
import InviteCard from './InviteCard';
import MonthlySummaryCard from './MonthlySummaryCard';
import { PlateFeed, ReactionList } from './PlateShare';
import RefillNotices from './RefillNotices';
import { ProposalList, ProposeCard } from './RemoteSetup';
import { randomId } from '@/lib/family/crypto';
import { useFoodName } from '@/components/diabetes/useFoodName';
import VoiceList, { type VoiceItem } from './VoiceList';
import VoiceRecorder from './VoiceRecorder';

/** A public point in central Dhaka, used only for the simulated "share my location" in demo mode. */
const DEMO_LOCATION = { lat: 23.7104, lng: 90.4074 };

const btn = 'min-h-12 w-full rounded-xl px-3 font-bold disabled:opacity-60';

const DAY = 86_400_000;

/** Sample medicine on the simulated parent's phone (12 pills, 2 a day → 6 days; one more dose → 5 days → alert). */
function demoPlan(now: number): MedicinePlan {
  return {
    id: 1,
    personId: 'me',
    brand: 'Comet',
    generic: 'Metformin Hydrochloride',
    strength: '500 mg',
    instructions: '1+0+1',
    times: ['08:00', '21:00'],
    startDate: monthStart(now),
    endDate: null,
    source: 'prescription',
    active: true,
    demo: true,
    pillsLeft: 12,
    pillsPerDose: 1,
    refillAlertedAt: null,
  };
}

/** Sample month for the simulated summary: a few readings (one low) and most doses marked taken. */
function demoMonth(now: number, plan: MedicinePlan) {
  const from = monthStart(now);
  const readings = [6.8, 7.4, 3.2, 8.1, 6.5].map((mmol, i) => ({ takenAt: Math.min(now - 3_600_000, from + i * 2 * DAY + 9 * 3_600_000), mmol }));
  const logs: DoseLog[] = doseTimes(plan, from, now).map((dueAt, i) => ({ personId: 'me', medicineId: 1, dueAt, status: i % 7 === 6 ? 'missed' : 'taken', recordedAt: dueAt }));
  return { readings, logs };
}

/**
 * Demo mode: the full family flow with two simulated phones in this browser — real encryption, the real relay code
 * (in memory), no server and no network.
 */
export default function FamilyDemo() {
  const t = useTranslations('family.demo');
  const [transport, setTransport] = useState(() => new MemoryTransport());
  const [resetDone, setResetDone] = useState(false);
  const [parent, setParent] = useState<FamilyState | null>(null);
  const [child, setChild] = useState<FamilyState | null>(null);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [childRemoved, setChildRemoved] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<VoiceItem[]>([]);
  const [plan, setPlan] = useState<MedicinePlan>(() => demoPlan(Date.now()));
  const [refillTold, setRefillTold] = useState(false);
  const [simpleOn, setSimpleOn] = useState(false);
  const food = useFoodName();
  const unit = useGlucoseUnit();
  const tv = useTranslations('family');
  const parentName = t('parentName');
  const childName = t('childName');

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  async function syncChild(c: FamilyState | null = child) {
    if (!c || childRemoved) return;
    const r = await poll(transport, c);
    if (r.removed) setChildRemoved(true);
    setChild(r.state);
  }

  async function syncParent(p: FamilyState | null = parent) {
    if (!p) return;
    const r = await poll(transport, p);
    setParent(r.state);
    if (r.voices.length || r.voiceRemovals.length) {
      setVoices((list) => {
        let next = list.filter((v) => !r.voiceRemovals.some((x) => x.rid === v.id));
        for (const v of r.voices) {
          const item: VoiceItem = { id: v.rid, fromName: v.fromName, time: v.time, kind: v.kind, seconds: v.seconds, active: true, audio: b64ToBlob(v.audio, v.mime) };
          next = [item, ...next.filter((x) => x.id !== v.rid)];
        }
        return next;
      });
    }
  }

  /** The simulated parent's phone shares its saved-medicine list (only when it changed). */
  async function shareList(p: FamilyState, pl: MedicinePlan) {
    const next = await shareMeds(transport, p, medOptions([pl]));
    setParent(next);
    return next;
  }

  /** Accept on the simulated parent's phone: only the reminder time changes; the dose text stays as written. */
  async function acceptDemo(pid: string) {
    const pending = parent!.proposals?.find((x) => x.p.pid === pid);
    if (!pending) return;
    let result: 'accepted' | 'stale' = 'accepted';
    let nextPlan = plan;
    if (pending.p.kind === 'simple') setSimpleOn(pending.p.on);
    else {
      const change = reminderChange(pending.p, [plan]);
      if (change.ok) nextPlan = { ...plan, times: change.times };
      else result = 'stale';
    }
    setPlan(nextPlan);
    const answered = await answerProposal(transport, parent!, pid, result);
    await shareList(answered, nextPlan);
    await syncChild();
  }

  async function sharePlateDemo() {
    const foods = ['rice', 'daal', 'fish', 'vegetable'].map((cls) => ({ cls, name: food(cls) }));
    setParent(await sharePlate(transport, parent!, { sid: randomId(), foods, signal: 'amber', takenAt: Date.now() }));
    await syncChild();
  }

  async function takeDose() {
    const p = { ...plan, pillsLeft: Math.max(0, (plan.pillsLeft ?? 0) - 1) };
    if (needsRefillAlert(p)) {
      await sendRefill(transport, parent!, { brand: p.brand, strength: p.strength, daysLeft: refillStatus(p)!.daysLeft ?? 0, at: Date.now() });
      p.refillAlertedAt = Date.now();
      setRefillTold(true);
      await syncChild();
    }
    setPlan(p);
  }

  async function shareSummary() {
    const now = Date.now();
    const { readings, logs } = demoMonth(now, plan);
    const summary = buildMonthlySummary(now, { checkinDays: parent!.checkinDays ?? [], readings, plans: [plan], logs });
    setParent(await sendSummary(transport, parent!, summary, now));
    await syncChild();
  }

  const alertFor = async (event: AlertEvent) =>
    run(async () => {
      await sendAlert(transport, parent!, alertPayload(event, Date.now(), DEMO_LOCATION));
      await syncChild();
    });

  const unseen = child?.alerts?.find((a) => !a.seen);
  const paired = !!parent && Object.keys(parent.members ?? {}).length > 0;

  return (
    <section className="space-y-3 rounded-2xl border-2 border-dashed border-teal-700 bg-teal-50/40 p-3" data-testid="family-demo">
      <h2 className="text-lg font-bold">{t('title')}</h2>
      <p className="text-sm">{t('body')}</p>
      <div className="grid grid-cols-1 gap-3 min-[720px]:grid-cols-2">
        <Phone title={t('parentPhone', { name: parentName })} testId="demo-parent">
          {!parent && (
            <button type="button" disabled={busy} data-testid="demo-setup" className={`${btn} bg-teal-800 text-white`} onClick={() => run(async () => setParent(await createFamily(transport)))}>
              {t('setup')}
            </button>
          )}
          {parent && !paired && requests.length === 0 && <InviteCard invite={inviteOf(parent)} full={false} compact />}
          {requests.map((r) => (
            <div key={r.id} className="space-y-2 rounded-xl border-2 border-amber-600 bg-amber-50 p-2" data-testid="demo-request">
              <p className="font-semibold">{t('requestFrom', { name: r.name ?? '?' })}</p>
              <button
                type="button"
                disabled={busy}
                data-testid="demo-approve"
                className={`${btn} bg-teal-800 text-white`}
                onClick={() =>
                  run(async () => {
                    const p = await approveDevice(transport, parent!, r);
                    await shareList(p, plan);
                    setRequests([]);
                    await syncChild();
                  })
                }
              >
                {t('approve', { name: r.name ?? '?' })}
              </button>
            </div>
          ))}
          {paired && (
            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                data-testid="demo-checkin"
                className={`${btn} min-h-16 bg-green-700 text-xl text-white`}
                onClick={() =>
                  run(async () => {
                    setParent(await sendCheckin(transport, parent!));
                    await syncChild();
                  })
                }
              >
                {t('checkin')}
              </button>
              <button type="button" disabled={busy} data-testid="demo-999" className={`${btn} bg-red-700 text-white`} onClick={() => alertFor('emergency_999')}>
                {t('tap999')}
              </button>
              <button type="button" disabled={busy} data-testid="demo-low" className={`${btn} border-2 border-red-700 text-red-800`} onClick={() => alertFor('low_sugar')}>
                {t('low')}
              </button>
              <p className="text-xs text-slate-700">{t('lowNote')}</p>
              <ProposalList
                proposals={parent!.proposals ?? []}
                plans={[plan]}
                onAccept={(pid) => run(() => acceptDemo(pid))}
                onDecline={(pid) =>
                  run(async () => {
                    setParent(await answerProposal(transport, parent!, pid, 'declined'));
                    await syncChild();
                  })
                }
              />
              <p className="text-sm" data-testid="demo-times" data-times={plan.times.join(',')}>
                {t('reminderTimes', { brand: plan.brand, times: plan.times.join(', '), dose: plan.instructions })}
              </p>
              {simpleOn && (
                <p role="status" className="text-sm font-semibold text-green-800" data-testid="demo-simple-on">
                  {t('simpleOnParent')}
                </p>
              )}
              <button type="button" disabled={busy} data-testid="demo-plate-share" className={`${btn} border-2 border-teal-800 text-teal-900`} onClick={() => run(sharePlateDemo)}>
                {t('plateShare')}
              </button>
              <ReactionList reactions={parent!.reactions ?? []} />
              {voices.length > 0 && (
                <>
                  <p role="status" className="text-sm font-semibold text-green-800" data-testid="demo-voice-received">
                    {t('voiceRecorded', { name: childName })}
                  </p>
                  <VoiceList
                    items={voices}
                    onToggle={(id, active) => setVoices((l) => l.map((v) => (v.id === id ? { ...v, active } : v)))}
                    onDelete={(id) => setVoices((l) => l.filter((v) => v.id !== id))}
                  />
                </>
              )}
              <div className="space-y-2 rounded-xl border-2 border-slate-300 bg-white p-2" data-testid="demo-refill">
                <p className="text-sm font-semibold">{t('medicine')}</p>
                <p className="text-sm" data-testid="demo-pills" data-pills={plan.pillsLeft ?? 0}>
                  {tv('refill.left', { brand: plan.brand, strength: plan.strength, days: refillStatus(plan)?.daysLeft ?? 0 })}
                </p>
                {refillTold && (
                  <p role="status" className="text-sm font-semibold text-amber-900" data-testid="demo-refill-parent">
                    {tv('refill.parentAlert', { brand: plan.brand, strength: plan.strength, days: refillStatus(plan)?.daysLeft ?? 0 })} {tv('refill.familyTold')}
                  </p>
                )}
                <button type="button" disabled={busy || (plan.pillsLeft ?? 0) <= 0} data-testid="demo-take-dose" className={`${btn} border-2 border-teal-800 text-teal-900`} onClick={() => run(takeDose)}>
                  {t('takeDose')}
                </button>
              </div>
              <button type="button" disabled={busy} data-testid="demo-summary-share" className={`${btn} border-2 border-teal-800 text-teal-900`} onClick={() => run(shareSummary)}>
                {t('summaryShare')}
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="demo-remove"
                className={`${btn} border-2 border-slate-500 text-slate-800`}
                onClick={() =>
                  run(async () => {
                    setParent(await removeDevice(transport, parent!, child!.deviceId));
                    setRotated(true);
                    await syncChild();
                  })
                }
              >
                {t('remove', { name: childName })}
              </button>
            </div>
          )}
          {rotated && (
            <p role="status" className="text-sm text-green-800" data-testid="demo-rotated">
              {t('keyRotated')}
            </p>
          )}
        </Phone>

        <Phone title={t('childPhone', { name: childName })} testId="demo-child">
          {parent && !child && (
            <button
              type="button"
              disabled={busy}
              data-testid="demo-join"
              className={`${btn} bg-teal-800 text-white`}
              onClick={() =>
                run(async () => {
                  const c = await joinFamily(transport, inviteOf(parent), { myName: childName, parentLabel: parentName });
                  setChild(c);
                  setRequests(await joinRequests(transport, parent));
                })
              }
            >
              {t('join')}
            </button>
          )}
          {!parent && <p className="text-sm text-slate-700">{t('waitSetup')}</p>}
          {child && childRemoved && (
            <p className="font-semibold" data-testid="demo-child-removed">
              {t('removedChild')}
            </p>
          )}
          {child && !childRemoved && child.status === 'pending' && <p data-testid="demo-child-pending">{t('childPending')}</p>}
          {child && !childRemoved && child.status === 'approved' && (
            <div className="space-y-2">
              <p className="font-semibold text-green-800" data-testid="demo-child-connected">
                {t('childConnected')}
              </p>
              {unseen ? (
                <FamilyAlertView embedded alert={unseen} parentLabel={parentName} onSeen={() => setChild(markAlertsSeen(child))} />
              ) : (
                <CheckinStatusCard parentLabel={parentName} lastCheckinAt={child.lastCheckinAt} deadline={child.checkinDeadline} />
              )}
              <RefillNotices notices={child.refills ?? []} parentLabel={parentName} />
              <PlateFeed
                plates={child.plates ?? []}
                parentLabel={parentName}
                onReact={async (sid, emoji, msg) => {
                  setChild(await sendReaction(transport, child, sid, emoji, msg));
                  await syncParent();
                }}
              />
              <ProposeCard
                parentLabel={parentName}
                meds={child.meds ?? []}
                sent={child.sentProposals ?? []}
                onSend={async (body, label) => {
                  setChild(await sendProposal(transport, child, body, label));
                  await syncParent();
                }}
              />
              {child.summaries?.[0] && <MonthlySummaryCard summary={child.summaries[0]} unit={unit} title={tv('summary.memberTitle', { parent: parentName })} />}
              <VoiceRecorder
                parentLabel={parentName}
                sent={child.sentVoices}
                onSend={async (v) => {
                  setChild(await sendVoice(transport, child, v));
                  await syncParent();
                }}
              />
            </div>
          )}
        </Phone>
      </div>
      <button
        type="button"
        data-testid="demo-reset"
        className="min-h-11 rounded-xl px-3 font-semibold text-teal-900 underline underline-offset-4"
        onClick={() => {
          setTransport(new MemoryTransport());
          setParent(null);
          setChild(null);
          setRequests([]);
          setChildRemoved(false);
          setRotated(false);
          setVoices([]);
          setPlan(demoPlan(Date.now()));
          setRefillTold(false);
          setSimpleOn(false);
          setResetDone(true);
          document.querySelector('[data-testid="family-demo"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        {t('reset')}
      </button>
      {resetDone && !parent && (
        <p role="status" className="text-green-800" data-testid="demo-reset-done">
          {t('resetDone')}
        </p>
      )}
    </section>
  );
}

function Phone({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2 rounded-3xl border-4 border-slate-800 bg-slate-50 p-3" data-testid={testId}>
      <p className="text-center text-sm font-bold text-slate-700">{title}</p>
      {children}
    </div>
  );
}
