'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { FAMILY_POLL_MS } from '@/config/family';
import { checkinStatus } from '@/lib/family/checkin';
import { joinRequests, markAlertsSeen, poll, type FamilyState } from '@/lib/family/client';
import { http, loadFamily, saveFamily } from '@/lib/family/local';
import { familyPremiumActive } from '@/lib/premium/family';
import FamilyAlertView from './FamilyAlertView';
import { useFamily } from './useFamily';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Runs on every page while the app is open: checks the relay (every few seconds, on return to the app and when a
 * push arrives), shows a full-screen alert on a child's phone, and banners for a missed check-in or a new join request.
 */
export default function FamilyListener() {
  const t = useTranslations('family.banner');
  const { ready, state, connected, demoMode } = useFamily();
  const pathname = usePathname();
  const [requests, setRequests] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const busy = useRef(false);

  const tick = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await loadFamily();
      if (!s || s.removed) return;
      if (s.role === 'parent') {
        setRequests((await joinRequests(http, s)).length);
        return;
      }
      const r = await poll(http, s);
      if (r.removed) await saveFamily({ ...r.state, removed: true });
      else if (r.state !== s) await saveFamily(r.state);
    } catch {
      /* offline: try again next time */
    } finally {
      busy.current = false;
      setNow(new Date());
    }
  }, []);

  const active = ready && connected && !!state && !state.removed;
  useEffect(() => {
    if (!active) return;
    const first = setTimeout(tick, 0);
    const id = setInterval(() => document.visibilityState === 'visible' && tick(), FAMILY_POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && tick();
    const onSw = (e: MessageEvent) => (e.data as { type?: string })?.type === 'family-new' && tick();
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onSw);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onSw);
    };
  }, [active, tick]);

  if (!active || !state) return null;
  const onFamilyPage = /\/family(\/|$)/.test(pathname);
  const parent = state.parentLabel ?? '';

  if (state.role === 'member' && state.status === 'approved') {
    const alert = (state.alerts ?? []).find((a) => !a.seen);
    if (alert) {
      return (
        <FamilyAlertView
          alert={alert}
          parentLabel={parent}
          parentPhone={state.parentPhone}
          onSeen={async () => {
            const s = await loadFamily();
            if (s) await saveFamily(markAlertsSeen(s));
          }}
        />
      );
    }
    const missed =
      familyPremiumActive({ demoMode }) && checkinStatus(state.lastCheckinAt, state.checkinDeadline, now) === 'missed' && state.missedDismissed !== today();
    if (missed && !onFamilyPage) {
      return (
        <Banner
          text={t('missed', { parent, deadline: state.checkinDeadline })}
          testId="banner-missed"
          onDismiss={async () => {
            const s = await loadFamily();
            if (s) await saveFamily({ ...s, missedDismissed: today() } satisfies FamilyState);
          }}
        />
      );
    }
  }
  if (state.role === 'parent' && requests > 0 && !onFamilyPage) return <Banner text={t('newDevice')} testId="banner-join-request" />;
  return null;
}

function Banner({ text, testId, onDismiss }: { text: string; testId: string; onDismiss?: () => void }) {
  const t = useTranslations('family.banner');
  return (
    <div role="status" data-testid={testId} className="fixed inset-x-0 top-0 z-[55] border-b-2 border-amber-700 bg-amber-50 p-3 text-amber-950 shadow-md">
      <div className="mx-auto flex max-w-md flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-semibold">{text}</p>
        <Link href="/family" className="inline-flex min-h-11 items-center rounded-xl bg-amber-700 px-4 font-bold text-white">
          {t('open')}
        </Link>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="min-h-11 rounded-xl border-2 border-amber-700 px-3 font-semibold">
            {t('dismiss')}
          </button>
        )}
      </div>
    </div>
  );
}
