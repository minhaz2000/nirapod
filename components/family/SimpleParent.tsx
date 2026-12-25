'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { Link } from '@/i18n/navigation';
import type { FamilyState } from '@/lib/family/client';
import { SOUND_CHANGED, enableSound, soundEnabled } from '@/lib/family/sound';
import { VOICES_CHANGED, listVoices, markVoicePlayed, playVoice, type PlayResult } from '@/lib/family/voice-local';
import { sendVoicePlayed } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import type { VoiceReminder } from '@/lib/store/db';
import CheckinButton from './CheckinButton';
import TelegramRequests from './TelegramRequests';

const big = 'flex min-h-24 w-full items-center justify-center gap-3 rounded-3xl px-4 text-center text-2xl font-bold shadow-md';

type Latest = { kind: 'voice'; at: number; v: VoiceReminder } | { kind: 'text'; at: number; name: string; text: string };

/**
 * The parent's ("Amma's") whole Family screen: three big things only — Emergency help (always free), "I'm fine"
 * and the latest message from the family. A one-time "Turn on sound" lets voice messages play by themselves while
 * Nirapod is open. Everything else (settings, invite, approvals) is behind "More", for whoever helps set it up.
 */
export default function SimpleParent({ state, save, onMore, pending }: { state: FamilyState; save: (s: FamilyState) => Promise<void>; onMore: () => void; pending: number }) {
  const t = useTranslations('family.simple');
  const format = useFormatter();
  const [sound, setSound] = useState(false);
  const [voices, setVoices] = useState<VoiceReminder[]>([]);
  const [played, setPlayed] = useState<PlayResult | null>(null);

  useEffect(() => {
    const load = () => listVoices().then(setVoices);
    const s = () => setSound(soundEnabled());
    const id = setTimeout(() => {
      s();
      void load();
    }, 0);
    window.addEventListener(VOICES_CHANGED, load);
    window.addEventListener(SOUND_CHANGED, s);
    return () => {
      clearTimeout(id);
      window.removeEventListener(VOICES_CHANGED, load);
      window.removeEventListener(SOUND_CHANGED, s);
    };
  }, []);

  const lastVoice = voices.filter((v) => v.active).sort((a, b) => b.receivedAt - a.receivedAt)[0];
  const lastText = state.messages?.[0];
  const latest: Latest | null =
    lastVoice && (!lastText || lastVoice.receivedAt >= lastText.receivedAt)
      ? { kind: 'voice', at: lastVoice.receivedAt, v: lastVoice }
      : lastText
        ? { kind: 'text', at: lastText.receivedAt, name: lastText.fromName, text: lastText.text }
        : null;
  const time = (ms: number) => format.dateTime(new Date(ms), { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });

  return (
    <section className="space-y-4" data-testid="parent-simple">
      <Link href="/emergency" data-testid="simple-emergency" className={`${big} bg-red-700 text-white hover:bg-red-800`}>
        <Icon name="alert" size={34} /> {t('emergency')}
      </Link>
      <p className="-mt-2 text-center text-sm font-semibold text-red-900">{t('emergencyFree')}</p>

      <CheckinButton />

      <Link href="/diabetes?tab=glucose" data-testid="simple-glucose" className={`${big} min-h-20 border-4 border-sky-800 bg-white text-sky-950`}>
        <Icon name="drop" size={30} /> {t('glucose')}
      </Link>

      {!sound ? (
        <div className="space-y-1">
          <button
            type="button"
            data-testid="simple-sound"
            onClick={() => void enableSound()}
            className={`${big} min-h-20 border-4 border-teal-800 bg-white text-teal-900`}
          >
            <Icon name="bell" size={30} /> {t('soundOn')}
          </button>
          <p className="text-center text-sm text-slate-700">{t('soundHint')}</p>
        </div>
      ) : (
        <p className="text-center font-semibold text-teal-900" data-testid="simple-sound-on">
          {t('soundIsOn')}
        </p>
      )}

      <section className="space-y-3 rounded-3xl border-4 border-teal-700 bg-white p-4" data-testid="simple-latest" data-kind={latest?.kind ?? 'none'}>
        <h2 className="text-xl font-bold">{t('latest')}</h2>
        {!latest && <p className="text-lg text-slate-700">{t('none')}</p>}
        {latest?.kind === 'text' && (
          <>
            <p className="text-2xl font-semibold" data-testid="simple-latest-text">
              {latest.text}
            </p>
            <p className="text-slate-700">{t('from', { name: latest.name, time: time(latest.at) })}</p>
          </>
        )}
        {latest?.kind === 'voice' && (
          <>
            <p className="text-lg">{t('voiceFrom', { name: latest.v.fromName, time: time(latest.at) })}</p>
            {latest.v.mode === 'once' && latest.v.playAt && !latest.v.playedAt && (
              <p className="font-semibold text-teal-900" data-testid="simple-latest-scheduled">
                {t('scheduled', { time: time(latest.v.playAt) })}
              </p>
            )}
            <button
              type="button"
              data-testid="simple-play"
              onClick={async () => {
                const r = await playVoice(latest.v.audio);
                setPlayed(r);
                if (r === 'voice' && latest.v.mode && latest.v.mode !== 'daily' && !latest.v.playedAt) {
                  await markVoicePlayed(latest.v.id);
                  await sendVoicePlayed(http, state, latest.v.from, latest.v.id).catch(() => undefined);
                }
              }}
              className={`${big} min-h-20 bg-teal-800 text-white`}
            >
              <Icon name="play" size={30} /> {t('play')}
            </button>
            {played && played !== 'voice' && <p className="text-red-800">{t('playFailed')}</p>}
          </>
        )}
      </section>

      <TelegramRequests state={state} save={save} />

      {pending > 0 && (
        <button
          type="button"
          data-testid="simple-pending"
          onClick={onMore}
          className="min-h-14 w-full rounded-2xl border-4 border-amber-600 bg-amber-50 px-4 text-lg font-bold text-amber-950"
        >
          {t('pending', { n: pending })}
        </button>
      )}
    </section>
  );
}
