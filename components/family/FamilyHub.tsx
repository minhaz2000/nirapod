'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import Notice from '@/components/Notice';
import { Link } from '@/i18n/navigation';
import { FAMILY_MAX_DEVICES, FAMILY_POLL_MS } from '@/config/family';
import {
  approveDevice,
  createFamily,
  createPairCode,
  inviteOf,
  joinRequests,
  removeDevice,
  setCheckinDeadline,
  type FamilyState,
  type JoinRequest,
} from '@/lib/family/client';
import { clearFamily, http, leaveAndForget } from '@/lib/family/local';
import { clearVoices } from '@/lib/family/voice-local';
import { familyPremiumActive } from '@/lib/premium/family';
import CheckinStatusCard from './CheckinStatusCard';
import FamilyDemo from './FamilyDemo';
import { MemberExtras, ParentExtras } from './FamilyExtras';
import FamilyNotifications from './FamilyNotifications';
import InviteCard from './InviteCard';
import { useFamily } from './useFamily';

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';
const primary = 'min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60';
const secondary = 'min-h-12 rounded-xl border-2 border-teal-800 px-4 font-bold text-teal-900 disabled:opacity-60';

/** The real Family Plan on this phone (parent or child), plus the two-phone demo when demo mode is on. */
export default function FamilyHub() {
  const t = useTranslations('family.hub');
  const { ready, state, connected, vapidPublicKey, demoMode, save } = useFamily();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const premium = familyPremiumActive({ demoMode });

  return (
    <div className="space-y-4">
      <section id="family-hub" className="scroll-mt-20 space-y-3" data-testid="family-hub" data-connected={ready ? String(connected) : undefined}>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Icon name="users" size={22} /> {t('title')}
        </h2>
        {!ready && <p>{t('loading')}</p>}
        {ready && !connected && (
          <div data-testid="family-not-connected">
            <Notice tone="warning">
              <p className="font-bold">{t('notConnected')}</p>
              <p>{t('notConnectedHint')}</p>
            </Notice>
          </div>
        )}
        {ready && connected && !state && (
          <div className={card} data-testid="family-start">
            <p className="font-bold">{t('start')}</p>
            <button
              type="button"
              disabled={busy}
              data-testid="family-setup-parent"
              className={primary}
              onClick={async () => {
                setBusy(true);
                try {
                  await save(await createFamily(http));
                  setError(false);
                } catch {
                  setError(true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('parentButton')}
            </button>
            <p className="text-sm text-slate-700">{t('parentHint')}</p>
            <Link href="/family/join" data-testid="family-join-link" className={`${secondary} flex items-center justify-center text-center`}>
              {t('childButton')}
            </Link>
            <p className="text-sm text-slate-700">{t('childHint')}</p>
            {error && <p className="text-red-800">{t('failed')}</p>}
          </div>
        )}
        {ready && state?.removed && (
          <div className={card} data-testid="family-removed">
            <p>{t('member.removed')}</p>
            <button type="button" className={secondary} onClick={() => clearFamily()} data-testid="family-forget">
              {t('forget')}
            </button>
          </div>
        )}
        {ready && connected && state && !state.removed && state.role === 'parent' && <ParentView state={state} save={save} premium={premium} />}
        {ready && connected && state && !state.removed && state.role === 'member' && (
          <MemberView state={state} save={save} premium={premium} vapidPublicKey={vapidPublicKey} />
        )}
        {ready && state && !state.removed && <LeaveButton role={state.role} />}
        <p className="text-sm font-semibold text-red-900" data-testid="family-emergency-free">
          {t('emergencyFree')}
        </p>
      </section>
      {ready && demoMode && <FamilyDemo />}
    </div>
  );
}

function ParentView({ state, save, premium }: { state: FamilyState; save: (s: FamilyState) => Promise<void>; premium: boolean }) {
  const t = useTranslations('family.hub');
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<'removed' | 'saved' | 'failed' | null>(null);
  const [deadline, setDeadline] = useState(state.checkinDeadline);
  const members = Object.entries(state.members ?? {});

  const refresh = useCallback(async () => {
    try {
      setRequests(await joinRequests(http, state));
    } catch {
      /* offline */
    }
  }, [state]);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const id = setInterval(() => document.visibilityState === 'visible' && refresh(), FAMILY_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  async function act(id: string, fn: () => Promise<FamilyState | void>, done?: 'removed' | 'saved') {
    setBusy(id);
    try {
      const next = await fn();
      if (next) await save(next);
      setNotice(done ?? null);
      await refresh();
    } catch {
      setNotice('failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {!premium && <Notice>{t('premiumLocked')}</Notice>}
      {premium && <p className="text-slate-700">{t('checkinWhere')}</p>}
      <InviteCard invite={inviteOf(state)} full={members.length + 1 + requests.length >= FAMILY_MAX_DEVICES} onWords={() => createPairCode(http, state)} />

      {requests.length > 0 && (
        <section className={`${card} border-2 border-amber-600`} data-testid="family-requests">
          <h3 className="font-bold">{t('requests.title')}</h3>
          <p className="text-sm">{t('requests.body')}</p>
          <ul className="space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="space-y-2" data-testid="family-request" data-name={r.name ?? ''}>
                <p className="font-semibold">{r.name ?? t('requests.unknown')}</p>
                <div className="grid grid-cols-2 gap-2">
                  {r.name !== null && (
                    <button type="button" disabled={busy === r.id} data-testid="request-approve" className="min-h-12 rounded-xl bg-teal-800 px-3 font-bold text-white" onClick={() => act(r.id, () => approveDevice(http, state, r))}>
                      {t('requests.approve')}
                    </button>
                  )}
                  <button type="button" disabled={busy === r.id} data-testid="request-reject" className={secondary} onClick={() => act(r.id, () => removeDevice(http, state, r.id))}>
                    {t('requests.reject')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={card} data-testid="family-devices">
        <h3 className="font-bold">{t('devices.title')}</h3>
        {members.length === 0 ? (
          <p className="text-slate-700">{t('devices.none')}</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {members.map(([id, m]) => (
              <li key={id} className="flex items-center justify-between gap-2 py-2" data-testid="family-device" data-name={m.name}>
                <span className="min-w-0 font-semibold break-words">{m.name}</span>
                <button type="button" disabled={busy === id} data-testid="device-remove" className="min-h-11 shrink-0 rounded-xl border-2 border-red-700 px-3 font-semibold text-red-800" onClick={() =>
                    act(
                      id,
                      async () => {
                        const next = await removeDevice(http, state, id);
                        await clearVoices(id);
                        return next;
                      },
                      'removed',
                    )
                  }>
                  {t('devices.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {notice === 'removed' && (
          <p role="status" className="text-green-800" data-testid="device-removed">
            {t('devices.removed')}
          </p>
        )}
      </section>

      <section className={card} data-testid="family-settings">
        <h3 className="font-bold">{t('settings.title')}</h3>
        {premium && (
          <div className="space-y-2">
            <label className="block">
              <span className="font-semibold">{t('settings.deadline')}</span>
              <input type="time" value={deadline} onChange={(e) => setDeadline(e.target.value)} data-testid="deadline-input" className="mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg" />
            </label>
            <button type="button" className={secondary} data-testid="deadline-save" disabled={busy === 'deadline'} onClick={() => act('deadline', () => setCheckinDeadline(http, state, deadline), 'saved')}>
              {t('settings.save')}
            </button>
            {notice === 'saved' && <p role="status" className="text-green-800">{t('settings.saved')}</p>}
          </div>
        )}
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" checked={!!state.shareLocation} onChange={(e) => save({ ...state, shareLocation: e.target.checked })} data-testid="share-location" className="mt-1 size-6 shrink-0 accent-teal-800" />
          <span>
            <span className="block font-semibold">{t('settings.location')}</span>
            <span className="block text-sm text-slate-700">{t('settings.locationHint')}</span>
          </span>
        </label>
        {notice === 'failed' && <p className="text-red-800">{t('failed')}</p>}
      </section>
      {premium && <ParentExtras state={state} save={save} />}
    </>
  );
}

function MemberView({
  state,
  save,
  premium,
  vapidPublicKey,
}: {
  state: FamilyState;
  save: (s: FamilyState) => Promise<void>;
  premium: boolean;
  vapidPublicKey: string | null;
}) {
  const t = useTranslations('family.hub');
  const ta = useTranslations('family.alert');
  const format = useFormatter();
  const parent = state.parentLabel ?? '';
  if (state.status === 'pending') {
    return (
      <div className={card} data-testid="family-pending">
        <p className="font-semibold">{t('member.pending', { parent })}</p>
      </div>
    );
  }
  const alerts = (state.alerts ?? []).slice(0, 5);
  return (
    <>
      <p className="font-semibold text-green-800" data-testid="family-connected">
        {t('member.connected', { parent })}
      </p>
      {premium ? (
        <>
          <CheckinStatusCard parentLabel={parent} parentPhone={state.parentPhone} lastCheckinAt={state.lastCheckinAt} deadline={state.checkinDeadline} />
          <MemberExtras state={state} save={save} />
        </>
      ) : (
        <Notice>{t('premiumLocked')}</Notice>
      )}
      {alerts.length > 0 && (
        <section className={card} data-testid="family-alert-history">
          <h3 className="font-bold">{ta('recent')}</h3>
          <ul className="space-y-1">
            {alerts.map((a) => (
              <li key={a.id} className="text-sm">
                {ta(a.event, { parent, time: format.dateTime(new Date(a.at), { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }) })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {state.keyChangedAt && <p className="text-sm text-slate-700">{t('keyChanged')}</p>}
      <FamilyNotifications state={state} vapidPublicKey={vapidPublicKey} />
    </>
  );
}

function LeaveButton({ role }: { role: 'parent' | 'member' }) {
  const t = useTranslations('family.hub.leave');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirm) {
    return (
      <button type="button" data-testid="family-leave" onClick={() => setConfirm(true)} className="min-h-12 w-full rounded-xl border-2 border-red-700 px-4 font-bold text-red-800">
        {role === 'parent' ? t('parent') : t('member')}
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-2xl border-2 border-red-700 bg-red-50 p-4" data-testid="family-leave-confirm">
      <p>{role === 'parent' ? t('confirmParent') : t('confirm')}</p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy}
          data-testid="family-leave-yes"
          onClick={async () => {
            setBusy(true);
            await leaveAndForget();
            setBusy(false);
            setConfirm(false);
          }}
          className="min-h-12 rounded-xl bg-red-700 px-3 font-bold text-white"
        >
          {t('yes')}
        </button>
        <button type="button" onClick={() => setConfirm(false)} className="min-h-12 rounded-xl border-2 border-slate-400 px-3 font-bold">
          {t('no')}
        </button>
      </div>
    </div>
  );
}
