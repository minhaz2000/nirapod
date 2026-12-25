'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import Icon from '@/components/Icon';
import { FAMILY_POLL_MS } from '@/config/family';
import { notify } from '@/lib/care/notify';
import { checkinStatus, missedCheckinAlertDue } from '@/lib/family/checkin';
import { joinRequests, markAlertsSeen, markPlatesSeen, markReactionsSeen, markRefillsSeen, poll, sendVoicePlayed, type FamilyState } from '@/lib/family/client';
import { http, loadFamily, saveFamily } from '@/lib/family/local';
import { checkRefills, syncMeds } from '@/lib/family/parent-local';
import { alertMissedCheckin } from '@/lib/family/alerts';
import { soundEnabled, unlockOnFirstTouch } from '@/lib/family/sound';
import { localDay } from '@/lib/family/summary';
import { dueVoiceMessages, dueVoiceReminders } from '@/lib/family/voice';
import { listVoices, markVoicePlayed, playVoice, storeVoices, voiceByItem, type PlayResult } from '@/lib/family/voice-local';
import { familyTexts } from './FamilyNotifications';
import { familyPremiumActive } from '@/lib/premium/family';
import { getSettings } from '@/lib/store/settings';
import type { VoiceReminder } from '@/lib/store/db';
import ReadAloud from '@/components/ReadAloud';
import FamilyAlertView from './FamilyAlertView';
import { useFamily } from './useFamily';

const today = () => new Date().toISOString().slice(0, 10);
const VOICE_KEY = 'nirapod.voice.lastCheck';
const MAX_BACKLOG = 2 * 3_600_000;
const FIRST_LOOKBACK = 15 * 60_000;

interface Extra {
  key: string;
  text: string;
  testId: string;
  voice?: VoiceReminder;
  played?: PlayResult;
}

/**
 * Runs on every page while the app is open: checks the relay (every few seconds, on return to the app and when a
 * push arrives), shows a full-screen alert on a child's phone, banners for a missed check-in, a join request or a
 * medicine running low, and plays voice reminders on the parent's phone at their time.
 */
export default function FamilyListener() {
  const t = useTranslations('family.banner');
  const tf = useTranslations('family');
  const tn = useTranslations('family.notify');
  const locale = useLocale();
  const { ready, state, connected, demoMode } = useFamily();
  const pathname = usePathname();
  const [requests, setRequests] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [extras, setExtras] = useState<Extra[]>([]);
  const busy = useRef(false);
  const tried = useRef(new Set<string>());
  const format = useFormatter();

  const addExtra = useCallback((e: Extra) => setExtras((x) => (x.some((y) => y.key === e.key) ? x.map((y) => (y.key === e.key ? e : y)) : [...x, e].slice(-3))), []);

  /** Plays a one-off voice message; once it really played, marks it and tells the sender ("played"). */
  const playMessage = useCallback(async (v: VoiceReminder, s: FamilyState): Promise<PlayResult> => {
    const played = await playVoice(v.audio, { beep: false });
    if (played === 'voice') {
      await markVoicePlayed(v.id);
      await sendVoicePlayed(http, s, v.from, v.id).catch(() => undefined);
    }
    return played;
  }, []);

  const tick = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await loadFamily();
      if (!s || s.removed) return;
      const premium = familyPremiumActive({ demoMode: (await getSettings()).demoMode });
      if (s.role === 'parent') {
        setRequests((await joinRequests(http, s)).length);
        const r = await poll(http, s);
        if (r.removed) return void (await saveFamily({ ...r.state, removed: true }));
        await storeVoices(r.voices, r.voiceRemovals);
        let next = r.state;
        // Messages from the family: a notification and a banner with the words.
        for (const m of r.messages) {
          const text = `${tf('chat.from', { name: m.fromName })}: ${m.text}`;
          await notify('Nirapod', text, `msg-${m.mid}`);
          addExtra({ key: `msg-${m.mid}`, text, testId: 'banner-message' });
        }
        // Missed check-in: the parent's own phone tells the family once a day, if Nirapod is open after the time.
        const sentAt = next.lastCheckinSentAt;
        if (premium && missedCheckinAlertDue(sentAt, next.checkinDeadline, Object.values(next.members ?? {}).map((m) => m.approvedAt), new Date()))
          alertMissedCheckin(localDay(Date.now()));
        // A message scheduled for later: say when it will play (only while the app is open — said honestly).
        for (const v of r.voices) {
          if (v.mode === 'once' && v.playAt && v.playAt > Date.now()) {
            const when = format.dateTime(new Date(v.playAt), { hour: 'numeric', minute: '2-digit', weekday: 'short' });
            const text = tf('voice.scheduledArrived', { name: v.fromName, time: when });
            await notify('Nirapod', text, `voice-sched-${v.rid}`);
            addExtra({ key: `voice-sched-${v.rid}`, text, testId: 'banner-voice-scheduled' });
          }
        }
        // One-off voice messages due now: play by themselves when sound is on, else a big Play button.
        for (const v of dueVoiceMessages(Date.now(), await listVoices())) {
          const key = `voice-msg-${v.id}`;
          if (tried.current.has(key)) continue;
          tried.current.add(key);
          const played = soundEnabled() ? await playMessage(v, next) : 'none';
          const text = tf('voice.messageFrom', { name: v.fromName });
          if (played !== 'voice') await notify('Nirapod', text, key);
          addExtra({ key, text, testId: 'banner-voice-message', voice: v, played });
        }
        // Remote setup (Premium): keep the family's copy of the saved-medicine list up to date.
        if (premium) next = await syncMeds(http, next).catch(() => next);
        if (next !== s) await saveFamily(next);
        for (const x of r.proposals) await notify('Nirapod', tf('remote.notify', { name: x.fromName }), `proposal-${x.p.pid}`);
        for (const x of r.reactions) await notify('Nirapod', tf('plate.reactionLine', { name: x.fromName, emoji: x.emoji, message: tf(`plate.messages.${x.msg}`) }), `reaction-${x.id}`);
        // Voice reminders due now: play the voice, or the normal sound if it cannot play.
        const nowMs = Date.now();
        const stored = Number(localStorage.getItem(VOICE_KEY));
        const since = Number.isFinite(stored) && stored > 0 ? Math.max(stored, nowMs - MAX_BACKLOG) : nowMs - FIRST_LOOKBACK;
        localStorage.setItem(VOICE_KEY, String(nowMs));
        for (const { reminder: v, at } of dueVoiceReminders(since, nowMs, await listVoices())) {
          const text = tf('voice.due', { name: v.fromName, kind: tf(`voice.kinds.${v.kind}`) });
          const played = await playVoice(v.audio);
          await notify('Nirapod', text, `voice-${v.id}-${at}`);
          addExtra({ key: `voice-${v.id}-${at}`, text, testId: 'banner-voice', voice: v, played });
        }
        // Medicines running low: this phone's alert, and (Premium) the family's phones.
        for (const low of await checkRefills(http, next, premium)) {
          const text = tf('refill.parentAlert', { brand: low.plan.brand, strength: low.plan.strength, days: low.daysLeft });
          const told = premium && Object.keys(next.members ?? {}).length > 0;
          const full = told ? `${text} ${tf('refill.familyTold')}` : text;
          await notify('Nirapod', full, `refill-${low.plan.id}`);
          addExtra({ key: `refill-${low.plan.id}`, text: full, testId: 'banner-refill-mine' });
        }
        return;
      }
      const r = await poll(http, s);
      if (r.removed) await saveFamily({ ...r.state, removed: true });
      else if (r.state !== s) await saveFamily(r.state);
      for (const n of r.refills) {
        const text = tf('refill.memberAlert', { parent: s.parentLabel ?? '', brand: n.brand, strength: n.strength, days: n.daysLeft });
        await notify('Nirapod', text, `refill-${n.id}`);
      }
      for (const p of r.plates) await notify('Nirapod', tf('plate.notify', { parent: s.parentLabel ?? '' }), `plate-${p.id}`);
    } catch {
      /* offline: try again next time */
    } finally {
      busy.current = false;
      setNow(new Date());
    }
  }, [tf, addExtra, format, playMessage]);

  /** A notification tap (deep link ?item=… or a message from the service worker): open that item, play a voice. */
  const openItem = useCallback(
    async (id: string) => {
      await tick();
      const s = await loadFamily();
      if (!s || s.role !== 'parent') return;
      const v = id ? await voiceByItem(id) : undefined;
      if (!v) return;
      const key = `voice-msg-${v.id}`;
      tried.current.add(key);
      // The tap on the notification is the user's go-ahead: try to play right away, whatever the sound setting.
      const played = await playMessage(v, s);
      addExtra({ key, text: tf('voice.messageFrom', { name: v.fromName }), testId: 'banner-voice-message', voice: v, played });
    },
    [tick, playMessage, addExtra, tf],
  );

  const active = ready && connected && !!state && !state.removed;

  useEffect(() => {
    // Notification wording for the service worker, in this phone's language (the push carries no text).
    navigator.serviceWorker?.getRegistration().then((reg) => reg?.active?.postMessage(familyTexts(tn, locale)), () => undefined);
    return unlockOnFirstTouch();
  }, [tn, locale]);

  useEffect(() => {
    if (!active) return;
    const id = new URLSearchParams(window.location.search).get('item');
    if (!id) return;
    history.replaceState(history.state, '', window.location.pathname);
    const t = setTimeout(() => void openItem(id), 0);
    return () => clearTimeout(t);
  }, [active, pathname, openItem]);
  useEffect(() => {
    if (!active) return;
    const first = setTimeout(tick, 0);
    const id = setInterval(() => document.visibilityState === 'visible' && tick(), FAMILY_POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && tick();
    const onSw = (e: MessageEvent) => {
      const d = e.data as { type?: string; id?: string };
      if (d?.type === 'family-new') void tick();
      if (d?.type === 'family-open') void openItem(typeof d.id === 'string' ? d.id : '');
    };
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onSw);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onSw);
    };
  }, [active, tick, openItem]);

  if (!active || !state) return null;
  const onFamilyPage = /\/family(\/|$)/.test(pathname);
  const parent = state.parentLabel ?? '';
  const banners: React.ReactNode[] = [];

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
      banners.push(
        <Banner
          key="missed"
          text={t('missed', { parent, deadline: state.checkinDeadline })}
          testId="banner-missed"
          onDismiss={async () => {
            const s = await loadFamily();
            if (s) await saveFamily({ ...s, missedDismissed: today() } satisfies FamilyState);
          }}
        />,
      );
    }
    const refill = (state.refills ?? []).find((r) => !r.seen);
    if (refill && !onFamilyPage) {
      banners.push(
        <Banner
          key="refill"
          text={t('refill', { parent, brand: refill.brand })}
          testId="banner-refill"
          onDismiss={async () => {
            const s = await loadFamily();
            if (s) await saveFamily(markRefillsSeen(s));
          }}
        />,
      );
    }
  }
  if (state.role === 'member' && state.status === 'approved' && !onFamilyPage && (state.plates ?? []).some((p) => !p.seen)) {
    banners.push(
      <Banner
        key="plate"
        text={tf('plate.notify', { parent })}
        testId="banner-plate"
        onDismiss={async () => {
          const s = await loadFamily();
          if (s) await saveFamily(markPlatesSeen(s));
        }}
      />,
    );
  }
  if (state.role === 'parent' && requests > 0 && !onFamilyPage) banners.push(<Banner key="join" text={t('newDevice')} testId="banner-join-request" />);
  if (state.role === 'parent' && !onFamilyPage && (state.proposals ?? []).length > 0) {
    const first = state.proposals![0]!;
    banners.push(<Banner key="proposal" text={tf('remote.notify', { name: first.fromName })} testId="banner-proposal" />);
  }
  const reaction = state.role === 'parent' ? (state.reactions ?? []).find((r) => !r.seen) : undefined;
  if (reaction && !onFamilyPage) {
    banners.push(
      <Banner
        key="reaction"
        text={tf('plate.reactionLine', { name: reaction.fromName, emoji: reaction.emoji, message: tf(`plate.messages.${reaction.msg}`) })}
        testId="banner-reaction"
        link={false}
        onDismiss={async () => {
          const s = await loadFamily();
          if (s) await saveFamily(markReactionsSeen(s));
        }}
      />,
    );
  }
  for (const e of extras) {
    banners.push(
      <Banner key={e.key} text={e.text} testId={e.testId} played={e.played} link={!e.voice} onDismiss={() => setExtras((x) => x.filter((y) => y.key !== e.key))}>
        {e.voice && (
          <>
            {e.played === 'voice' && (
              <p className="w-full text-sm font-semibold" data-testid="banner-voice-playing">
                {tf('voice.playing')}
              </p>
            )}
            {e.played !== 'voice' && <p className="w-full text-sm">{e.played === 'beep' ? tf('voice.playedBeep') : tf('voice.tapToPlay')}</p>}
            <button
              type="button"
              data-testid="banner-voice-play"
              onClick={async () => {
                const v = e.voice!;
                const s = await loadFamily();
                const played = v.mode && v.mode !== 'daily' && s ? await playMessage(v, s) : await playVoice(v.audio);
                setExtras((x) => x.map((y) => (y.key === e.key ? { ...y, played } : y)));
              }}
              className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-amber-700 px-4 font-bold text-white"
            >
              <Icon name="play" size={18} /> {tf('voice.play')}
            </button>
          </>
        )}
      </Banner>,
    );
  }
  if (!banners.length) return null;
  return <div className="fixed inset-x-0 top-0 z-[55] space-y-px">{banners}</div>;
}

function Banner({
  text,
  testId,
  onDismiss,
  link = true,
  children,
  played,
}: {
  played?: PlayResult;
  text: string;
  testId: string;
  onDismiss?: () => void;
  link?: boolean;
  children?: React.ReactNode;
}) {
  const t = useTranslations('family.banner');
  return (
    <div role="status" data-testid={testId} data-played={played} className="border-b-2 border-amber-700 bg-amber-50 p-3 text-amber-950 shadow-md">
      <div className="mx-auto flex max-w-md flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-semibold">{text}</p>
        <ReadAloud text={text} />
        {children}
        {link && (
          <Link href="/family" className="inline-flex min-h-11 items-center rounded-xl bg-amber-700 px-4 font-bold text-white">
            {t('open')}
          </Link>
        )}
        {onDismiss && (
          <button type="button" onClick={onDismiss} data-testid="banner-dismiss" className="min-h-11 rounded-xl border-2 border-amber-700 px-3 font-semibold">
            {t('dismiss')}
          </button>
        )}
      </div>
    </div>
  );
}
