'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  alertPayload,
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
  type AlertEvent,
  type FamilyState,
  type JoinRequest,
} from '@/lib/family/client';
import { MemoryTransport } from '@/lib/family/transport';
import CheckinStatusCard from './CheckinStatusCard';
import FamilyAlertView from './FamilyAlertView';
import InviteCard from './InviteCard';

/** A public point in central Dhaka, used only for the simulated "share my location" in demo mode. */
const DEMO_LOCATION = { lat: 23.7104, lng: 90.4074 };

const btn = 'min-h-12 w-full rounded-xl px-3 font-bold disabled:opacity-60';

/**
 * Demo mode: the full family flow with two simulated phones in this browser — real encryption, the real relay code
 * (in memory), no server and no network.
 */
export default function FamilyDemo() {
  const t = useTranslations('family.demo');
  const [transport, setTransport] = useState(() => new MemoryTransport());
  const [parent, setParent] = useState<FamilyState | null>(null);
  const [child, setChild] = useState<FamilyState | null>(null);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [childRemoved, setChildRemoved] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [busy, setBusy] = useState(false);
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
                    setParent(p);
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
        }}
      >
        {t('reset')}
      </button>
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
