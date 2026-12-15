'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { VOICE_MAX_SECONDS } from '@/config/family';
import { DOSE_SLOT_TIMES } from '@/config/medicine-times';
import type { SentVoice } from '@/lib/family/client';
import { randomId } from '@/lib/family/crypto';
import { VOICE_KINDS, formatSeconds, type VoiceKind, type VoicePayload } from '@/lib/family/voice';
import { blobToB64, recorderMime, startRecording, type Recording } from '@/lib/family/voice-local';

interface Props {
  parentLabel: string;
  onSend: (v: VoicePayload) => Promise<void>;
  sent?: SentVoice[];
  onRemove?: (rid: string) => Promise<void>;
}

const field = 'mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 bg-white px-3 text-lg';

/** A family member records up to 20 seconds in their own voice and sends it (encrypted) to the parent's phone. */
export default function VoiceRecorder({ parentLabel, onSend, sent = [], onRemove }: Props) {
  const t = useTranslations('family.voice');
  const [time, setTime] = useState<string>(DOSE_SLOT_TIMES.morning);
  const [kind, setKind] = useState<VoiceKind>('medicine');
  const [phase, setPhase] = useState<'idle' | 'recording' | 'ready' | 'sending'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [rec, setRec] = useState<Recording | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [msg, setMsg] = useState<'noMic' | 'failed' | 'sent' | null>(null);
  const [sentAt, setSentAt] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  async function record() {
    setMsg(null);
    if (!recorderMime()) return setMsg('noMic');
    try {
      const r = await startRecording(setElapsed);
      stopRef.current = r.stop;
      setElapsed(0);
      setPhase('recording');
      const done = await r.done;
      setRec(done);
      setUrl(URL.createObjectURL(done.blob));
      setPhase('ready');
    } catch {
      setPhase('idle');
      setMsg('noMic');
    }
  }

  async function send() {
    if (!rec) return;
    setPhase('sending');
    try {
      await onSend({ rid: randomId(), time, kind, mime: rec.mime, seconds: Math.round(rec.seconds * 10) / 10, audio: await blobToB64(rec.blob) });
      setSentAt(time);
      setMsg('sent');
      setRec(null);
      setUrl(null);
      setPhase('idle');
    } catch {
      setMsg('failed');
      setPhase('ready');
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="voice-recorder">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="mic" size={20} /> {t('title')}
      </h3>
      <p className="text-sm text-slate-700">{t('memberIntro', { parent: parentLabel, max: VOICE_MAX_SECONDS })}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="font-semibold">{t('time')}</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} data-testid="voice-time" />
        </label>
        <label className="block">
          <span className="font-semibold">{t('kind')}</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as VoiceKind)} className={field} data-testid="voice-kind">
            {VOICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {phase === 'recording' ? (
        <div className="space-y-2" role="status">
          <p className="font-semibold text-red-800" data-testid="voice-recording">
            {t('recording', { time: formatSeconds(elapsed), max: formatSeconds(VOICE_MAX_SECONDS) })}
          </p>
          <button type="button" onClick={() => stopRef.current?.()} data-testid="voice-stop" className="min-h-12 w-full rounded-xl bg-red-700 px-4 font-bold text-white">
            {t('stop')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={record}
          disabled={phase === 'sending'}
          data-testid="voice-record"
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-teal-800 px-4 font-bold text-teal-900 disabled:opacity-60"
        >
          <Icon name="mic" size={20} /> {rec ? t('again') : t('record')}
        </button>
      )}

      {rec && url && phase !== 'recording' && (
        <div className="space-y-2" data-testid="voice-preview" data-mime={rec.mime}>
          <p className="text-sm font-semibold">{t('preview', { time: formatSeconds(rec.seconds) })}</p>
          <audio controls src={url} className="w-full" />
          <button type="button" onClick={send} disabled={phase === 'sending'} data-testid="voice-send" className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60">
            {phase === 'sending' ? t('sending') : t('send', { parent: parentLabel })}
          </button>
        </div>
      )}

      {msg === 'sent' && (
        <p role="status" className="text-green-800" data-testid="voice-sent">
          {t('sent', { parent: parentLabel, time: sentAt })}
        </p>
      )}
      {msg === 'noMic' && (
        <p role="alert" className="text-red-800" data-testid="voice-nomic">
          {t('noMic')}
        </p>
      )}
      {msg === 'failed' && (
        <p role="alert" className="text-red-800">
          {t('failed')}
        </p>
      )}

      {sent.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-3" data-testid="voice-sent-list">
          <h4 className="font-semibold">{t('sentTitle')}</h4>
          <ul className="space-y-2">
            {sent.map((v) => (
              <li key={v.rid} className="flex items-center justify-between gap-2" data-testid="voice-sent-item">
                <span className="min-w-0 text-sm">{t('line', { time: v.time, kind: t(`kinds.${v.kind}`), length: formatSeconds(v.seconds) })}</span>
                {onRemove && (
                  <button type="button" onClick={() => onRemove(v.rid)} data-testid="voice-sent-remove" className="min-h-11 shrink-0 rounded-xl border-2 border-slate-500 px-3 font-semibold">
                    {t('remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
