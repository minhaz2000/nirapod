'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import type { VoiceKind } from '@/lib/family/voice';
import { formatSeconds } from '@/lib/family/voice';
import { playVoice, type PlayResult } from '@/lib/family/voice-local';

export interface VoiceItem {
  id: string;
  fromName: string;
  time: string;
  kind: VoiceKind;
  seconds: number;
  active: boolean;
  audio: Blob;
}

interface Props {
  items: VoiceItem[];
  onToggle: (id: string, active: boolean) => void;
  onDelete: (id: string) => void;
}

/** Parent's phone: the voice reminders the family sent — play, turn on/off, delete. */
export default function VoiceList({ items, onToggle, onDelete }: Props) {
  const t = useTranslations('family.voice');
  const [played, setPlayed] = useState<{ id: string; result: PlayResult } | null>(null);
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="voice-list">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="mic" size={20} /> {t('parentTitle')}
      </h3>
      <p className="text-sm text-slate-700">{t('parentIntro')}</p>
      {items.length === 0 && <p className="text-slate-700">{t('none')}</p>}
      <ul className="space-y-3">
        {items.map((v) => (
          <li key={v.id} className="space-y-2 rounded-xl border-2 border-slate-200 p-3" data-testid="voice-item" data-time={v.time} data-active={String(v.active)}>
            <p className="font-semibold">{t('line', { time: v.time, kind: t(`kinds.${v.kind}`), length: formatSeconds(v.seconds) })}</p>
            <p className="text-sm text-slate-700">{t('from', { name: v.fromName })}</p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="voice-play"
                onClick={async () => setPlayed({ id: v.id, result: await playVoice(v.audio) })}
                className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-teal-800 px-2 font-bold text-white"
              >
                <Icon name="play" size={18} /> {t('play')}
              </button>
              <button
                type="button"
                aria-pressed={v.active}
                data-testid="voice-toggle"
                onClick={() => onToggle(v.id, !v.active)}
                className={`min-h-11 rounded-xl border-2 px-2 font-semibold ${v.active ? 'border-green-700 text-green-900' : 'border-slate-500 text-slate-700'}`}
              >
                {v.active ? t('on') : t('off')}
              </button>
              <button type="button" data-testid="voice-delete" onClick={() => onDelete(v.id)} className="min-h-11 rounded-xl border-2 border-red-700 px-2 font-semibold text-red-800">
                {t('delete')}
              </button>
            </div>
            {played?.id === v.id && (
              <p role="status" className="text-sm" data-testid="voice-played" data-result={played.result}>
                {played.result === 'voice' ? '' : t('playedBeep')}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
