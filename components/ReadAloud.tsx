'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { pickVoice } from '@/lib/a11y/speech';
import { useSimpleMode } from './SimpleMode';

function useVoice(locale: string): SpeechSynthesisVoice | null {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const load = () => setVoice(pickVoice(synth.getVoices(), locale));
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => synth.removeEventListener?.('voiceschanged', load);
  }, [locale]);
  return voice;
}

/** Simple mode: "Read aloud" — shown only when simple mode is on and the phone has a voice for this language. */
export default function ReadAloud({ text, className = '' }: { text: string; className?: string }) {
  const t = useTranslations('simple');
  const locale = useLocale();
  const simple = useSimpleMode();
  const voice = useVoice(locale);
  if (!simple || !voice) return null;
  return (
    <button
      type="button"
      data-testid="read-aloud"
      aria-label={t('readAloud')}
      className={`inline-flex min-h-11 items-center gap-1 rounded-xl border-2 border-teal-800 bg-white px-3 font-bold text-teal-900 ${className}`}
      onClick={() => {
        const synth = window.speechSynthesis;
        synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = 0.9;
        synth.speak(u);
      }}
    >
      <Icon name="play" size={18} /> {t('readAloud')}
    </button>
  );
}
