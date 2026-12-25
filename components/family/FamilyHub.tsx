'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import Notice from '@/components/Notice';
import { Link } from '@/i18n/navigation';
import { FAMILY_MAX_DEVICES, FAMILY_POLL_MS } from '@/config/family';
import {
  approveDevice,
  createFamily,
  advancePairCode,
  startPairCode,
  inviteOf,
  joinRequests,
  removeDevice,
  setCheckinDeadline,
  type FamilyState,
  type JoinRequest,
  type PairSession,
  sendFamilyMessage,
} from '@/lib/family/client';
import { clearFamily, http, leaveAndForget } from '@/lib/family/local';
import { clearVoices } from '@/lib/family/voice-local';
import { FAMILY_FREE_FEATURES, familyPremiumActive, type FamilyFeatureId } from '@/lib/premium/family';
import CheckinStatusCard from './CheckinStatusCard';
import Feature, { type LiveFeature } from './FamilyFeature';
import FamilyDemo from './FamilyDemo';
import { MemberExtras, ParentExtras } from './FamilyExtras';
import FamilyNotifications from './FamilyNotifications';
import InviteCard, { formatVnum } from './InviteCard';
import MessageComposer from './MessageComposer';
import { useFamily } from './useFamily';

/** Fired by the feature cards below the hub (FamilyPlan) with a FamilyFeatureId as `detail`. */
export const FAMILY_FEATURE_EVENT = 'nirapod:family-feature';

/** Where a feature lives outside the Family page, per role (a link is shown with the explanation). */
const ELSEWHERE: Partial<
  Record<
    LiveFeature,
    {
      parent?: '/' | '/diabetes' | '/emergency';
      member?: '/' | '/diabetes' | '/emergency';
    }
  >
> = {
  checkin: { parent: '/' },
  plate: { parent: '/diabetes' },
  emergency: { parent: '/emergency' },
  refill: { parent: '/diabetes' },
};
/** Features that need at least one approved family member on the parent's phone. */
const NEEDS_MEMBER: readonly LiveFeature[] = ['checkin', 'voice', 'remote', 'plate', 'story', 'emergency'];

type FocusReason = 'notConnected' | 'noFamily' | 'removed' | 'pending' | 'locked' | 'needMember' | 'here';

export function featureFocusReason(opts: { id: LiveFeature; connected: boolean; state: FamilyState | null; premium: boolean }): FocusReason {
  const { id, connected, state, premium } = opts;
  if (!connected) return 'notConnected';
  if (!state) return 'noFamily';
  if (state.removed) return 'removed';
  if (state.role === 'member' && state.status === 'pending') return 'pending';
  if (!premium && !FAMILY_FREE_FEATURES.includes(id)) return 'locked';
  if (state.role === 'parent' && !Object.keys(state.members ?? {}).length && NEEDS_MEMBER.includes(id)) return 'needMember';
  return 'here';
}

/**
 * Answer to a feature card tap: scrolls to the feature on this phone and highlights it, or explains why it is not
 * available yet (not paired, waiting for approval, Premium) and what to do — never a silent no-op.
 */
function FeatureFocus({ id, reason, state, onClose }: { id: LiveFeature; reason: FocusReason; state: FamilyState | null; onClose: () => void }) {
  const t = useTranslations('family.focus');
  const tf = useTranslations('family.features');
  const role = state?.role === 'member' ? 'member' : 'parent';
  const parent = state?.parentLabel ?? '';
  const elsewhere = reason === 'here' ? ELSEWHERE[id]?.[role] : undefined;
  useEffect(() => {
    const found = reason === 'here' ? document.getElementById(`family-feature-${id}`) : null;
    // An empty section (nothing shared yet) has no height: the notice itself, which says so, is shown instead.
    const target = found && found.offsetHeight > 0 ? found : null;
    const el = target ?? document.getElementById('family-feature-notice');
    el?.scrollIntoView({ block: 'start' });
    if (!target) return;
    target.dataset.highlight = 'true';
    const off = setTimeout(() => delete target.dataset.highlight, 2500);
    return () => clearTimeout(off);
  }, [id, reason]);
  const tone = reason === 'here' ? 'border-teal-700 bg-teal-50 text-teal-950' : 'border-amber-600 bg-amber-50 text-amber-950';
  return (
    <div
      id="family-feature-notice"
      role="status"
      data-testid="family-feature-notice"
      data-feature={id}
      data-reason={reason}
      className={`scroll-mt-20 space-y-2 rounded-2xl border-2 p-3 ${tone}`}
    >
      <p className="font-bold">{tf(`${id}.title`)}</p>
      <p>{reason === 'here' ? t(`where.${id}.${role}`, { parent }) : t(reason, { parent })}</p>
      {reason === 'locked' && (
        <Link href="/settings" data-testid="focus-open-settings" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
          {t('openSettings')}
        </Link>
      )}
      {elsewhere && (
        <Link href={elsewhere} data-testid="focus-go" className="flex min-h-12 items-center justify-center rounded-xl bg-teal-800 px-4 font-bold text-white">
          {t(`go.${elsewhere === '/' ? 'home' : elsewhere.slice(1)}`)}
        </Link>
      )}
      <button type="button" onClick={onClose} data-testid="focus-close" className="min-h-11 font-semibold underline underline-offset-4">
        {t('close')}
      </button>
    </div>
  );
}

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';
const primary = 'min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60';
const secondary = 'min-h-12 rounded-xl border-2 border-teal-800 px-4 font-bold text-teal-900 disabled:opacity-60';

/** The real Family Plan on this phone (parent or child), plus the two-phone demo when demo mode is on. */
export default function FamilyHub({ role }: { role?: 'parent' | 'child' } = {}) {
  const t = useTranslations('family.hub');
  const { ready, state, connected, vapidPublicKey, demoMode, save } = useFamily();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const premium = familyPremiumActive({ demoMode });
  const [focus, setFocus] = useState<{ id: LiveFeature; n: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<FamilyFeatureId>).detail;
      if (id !== 'visit') setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
    };
    window.addEventListener(FAMILY_FEATURE_EVENT, on);
    return () => window.removeEventListener(FAMILY_FEATURE_EVENT, on);
  }, []);

  return (
    <div className="space-y-4">
      <section id="family-hub" className="scroll-mt-20 space-y-3" data-testid="family-hub" data-connected={ready ? String(connected) : undefined}>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Icon name="users" size={22} /> {t('title')}
        </h2>
        {!ready && <p>{t('loading')}</p>}
        {ready && focus && (
          <FeatureFocus
            key={focus.n}
            id={focus.id}
            reason={featureFocusReason({
              id: focus.id,
              connected,
              state,
              premium,
            })}
            state={state}
            onClose={() => setFocus(null)}
          />
        )}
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
            {role !== 'parent' && (
              <>
                <Link href="/family/join" data-testid="family-join-link" className={`${secondary} flex items-center justify-center text-center`}>
                  {t('childButton')}
                </Link>
                <p className="text-sm text-slate-700">{t('childHint')}</p>
              </>
            )}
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
  const locale = useLocale();
  const pairCode = useMemo(() => ({ start: () => startPairCode(http, state), advance: (p: PairSession) => advancePairCode(http, state, p) }), [state]);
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
      <InviteCard invite={inviteOf(state)} full={members.length + 1 + requests.length >= FAMILY_MAX_DEVICES} onCode={pairCode} />

      {requests.length > 0 && (
        <section className={`${card} border-2 border-amber-600`} data-testid="family-requests">
          <h3 className="font-bold">{t('requests.title')}</h3>
          <p className="text-sm">{t('requests.body')}</p>
          <ul className="space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="space-y-2" data-testid="family-request" data-name={r.name ?? ''}>
                <p className="font-semibold">{r.name ?? t('requests.unknown')}</p>
                {r.vnum && (
                  <p className="text-sm font-semibold" data-testid="request-vnum" data-vnum={r.vnum}>
                    {t('requests.vnum', { n: formatVnum(r.vnum, locale) })}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {r.name !== null && (
                    <button
                      type="button"
                      disabled={busy === r.id}
                      data-testid="request-approve"
                      className="min-h-12 rounded-xl bg-teal-800 px-3 font-bold text-white"
                      onClick={() => act(r.id, () => approveDevice(http, state, r))}
                    >
                      {t('requests.approve')}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy === r.id}
                    data-testid="request-reject"
                    className={secondary}
                    onClick={() => act(r.id, () => removeDevice(http, state, r.id))}
                  >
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
                <button
                  type="button"
                  disabled={busy === id}
                  data-testid="device-remove"
                  className="min-h-11 shrink-0 rounded-xl border-2 border-red-700 px-3 font-semibold text-red-800"
                  onClick={() =>
                    act(
                      id,
                      async () => {
                        const next = await removeDevice(http, state, id);
                        await clearVoices(id);
                        return next;
                      },
                      'removed',
                    )
                  }
                >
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
          <Feature id="checkin">
            <label className="block">
              <span className="font-semibold">{t('settings.deadline')}</span>
              <input
                type="time"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                data-testid="deadline-input"
                className="mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg"
              />
            </label>
            <button
              type="button"
              className={secondary}
              data-testid="deadline-save"
              disabled={busy === 'deadline'}
              onClick={() => act('deadline', () => setCheckinDeadline(http, state, deadline), 'saved')}
            >
              {t('settings.save')}
            </button>
            {notice === 'saved' && (
              <p role="status" className="text-green-800">
                {t('settings.saved')}
              </p>
            )}
          </Feature>
        )}
        <Feature id="emergency">
          <label className="flex min-h-11 cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={!!state.shareLocation}
              onChange={(e) => save({ ...state, shareLocation: e.target.checked })}
              data-testid="share-location"
              className="mt-1 size-6 shrink-0 accent-teal-800"
            />
            <span>
              <span className="block font-semibold">{t('settings.location')}</span>
              <span className="block text-sm text-slate-700">{t('settings.locationHint')}</span>
            </span>
          </label>
        </Feature>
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
  const locale = useLocale();
  const parent = state.parentLabel ?? '';
  if (state.status === 'pending') {
    return (
      <div className={card} data-testid="family-pending">
        <p className="font-semibold">{t('member.pending', { parent })}</p>
        {state.pairVnum && (
          <p className="mt-2 rounded-lg bg-teal-50 p-2 text-lg font-bold" data-testid="family-pending-vnum" data-vnum={state.pairVnum}>
            {t('member.verify', { n: formatVnum(state.pairVnum, locale) })}
          </p>
        )}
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
          <MessageComposer parentLabel={parent} sent={state.sentMessages} onSend={async (m) => save(await sendFamilyMessage(http, state, m))} />
          <Feature id="checkin">
            <CheckinStatusCard parentLabel={parent} parentPhone={state.parentPhone} lastCheckinAt={state.lastCheckinAt} deadline={state.checkinDeadline} />
          </Feature>
          <MemberExtras state={state} save={save} />
        </>
      ) : (
        <Notice>{t('premiumLocked')}</Notice>
      )}
      <Feature id="emergency">
        {alerts.length > 0 && (
          <section className={card} data-testid="family-alert-history">
            <h3 className="font-bold">{ta('recent')}</h3>
            <ul className="space-y-1">
              {alerts.map((a) => (
                <li key={a.id} className="text-sm">
                  {ta(a.event, {
                    parent,
                    time: format.dateTime(new Date(a.at), {
                      hour: 'numeric',
                      minute: '2-digit',
                      day: 'numeric',
                      month: 'short',
                    }),
                  })}
                </li>
              ))}
            </ul>
          </section>
        )}
        {state.keyChangedAt && <p className="text-sm text-slate-700">{t('keyChanged')}</p>}
        <FamilyNotifications state={state} vapidPublicKey={vapidPublicKey} />
      </Feature>
    </>
  );
}

function LeaveButton({ role }: { role: 'parent' | 'member' }) {
  const t = useTranslations('family.hub.leave');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirm) {
    return (
      <button
        type="button"
        data-testid="family-leave"
        onClick={() => setConfirm(true)}
        className="min-h-12 w-full rounded-xl border-2 border-red-700 px-4 font-bold text-red-800"
      >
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
