'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { MESSAGE_MAX_CHARS, PRESET_MESSAGES, type PresetId } from '@/lib/family/chat';
import type { FamilyState } from '@/lib/family/client';

interface Props {
  parentLabel: string;
  sent: FamilyState['sentMessages'];
  onSend: (msg: { preset?: PresetId; text: string }) => Promise<void>;
}

/**
 * Child's phone: one tap on a suggested message (or type your own) → it goes to the parent's phone, sealed, with a
 * push. The suggestions are kind words only: no medical advice, nothing about changing a medicine (rule 3).
 */
export default function MessageComposer({ parentLabel, sent = [], onSend }: Props) {
  const t = useTranslations('family.chat');
  const format = useFormatter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<'sent' | 'failed' | null>(null);

  async function send(msg: { preset?: PresetId; text: string }, key: string) {
    setBusy(key);
    setResult(null);
    try {
      await onSend(msg);
      setResult('sent');
      if (key === 'typed') setText('');
    } catch {
      setResult('failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="message-composer">
      <h3 className="text-lg font-bold">{t('title', { parent: parentLabel })}</h3>
      <p className="text-sm text-slate-700">{t('hint')}</p>
      <div className="grid gap-2">
        {PRESET_MESSAGES.map((id) => {
          const words = t(`presets.${id}`, { parent: parentLabel });
          return (
            <button
              key={id}
              type="button"
              disabled={busy !== null}
              data-testid="message-preset"
              data-preset={id}
              onClick={() => send({ preset: id, text: words }, id)}
              className="min-h-12 rounded-xl border-2 border-teal-700 bg-teal-50 px-3 text-left text-lg font-semibold text-teal-950 disabled:opacity-60"
            >
              {busy === id ? t('sending') : words}
            </button>
          );
        })}
      </div>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send({ text }, 'typed');
        }}
      >
        <label className="block">
          <span className="font-semibold">{t('own')}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MESSAGE_MAX_CHARS}
            rows={2}
            data-testid="message-text"
            className="mt-1 w-full rounded-xl border-2 border-slate-400 px-3 py-2 text-lg"
          />
        </label>
        <button
          type="submit"
          disabled={busy !== null || !text.trim()}
          data-testid="message-send"
          className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60"
        >
          {busy === 'typed' ? t('sending') : t('send')}
        </button>
      </form>
      {result && (
        <p
          role="status"
          data-testid="message-result"
          data-result={result}
          className={result === 'sent' ? 'font-semibold text-green-800' : 'font-semibold text-red-800'}
        >
          {t(result, { parent: parentLabel })}
        </p>
      )}
      {sent.length > 0 && (
        <ul className="space-y-1 text-sm text-slate-700" data-testid="message-sent-list">
          {sent.slice(0, 3).map((m) => (
            <li key={m.mid} data-testid="message-sent-item">
              {format.dateTime(new Date(m.sentAt), { hour: 'numeric', minute: '2-digit' })} · {m.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
