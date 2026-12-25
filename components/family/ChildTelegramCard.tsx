'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import Icon from '@/components/Icon';
import { sendTelegramContact, type FamilyState } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import { checkLinkCode, createLinkCode, loadTelegram, telegramStatus, type LinkCode } from '@/lib/telegram/local';

/**
 * Child's phone: get the parent's alerts on my own Telegram. I press Start on the bot; the chat id then goes sealed
 * (family key) to the parent's phone, which sends the alerts — and only after the parent taps Allow there.
 */
export default function ChildTelegramCard({ state, save }: { state: FamilyState; save: (s: FamilyState) => Promise<void> }) {
  const t = useTranslations('family.telegram.child');
  const locale = useLocale() === 'en' ? 'en' : 'bn';
  const parent = state.parentLabel ?? '';
  const [connected, setConnected] = useState<boolean | null>(null);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [svg, setSvg] = useState('');
  const [msg, setMsg] = useState<'failed' | 'expired' | null>(null);

  useEffect(() => {
    let alive = true;
    telegramStatus().then((s) => alive && setConnected(s.connected));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!code) return;
    let alive = true;
    QRCode.toString(code.link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then((x) => alive && setSvg(x), () => undefined);
    const id = setInterval(async () => {
      try {
        const r = await checkLinkCode(await loadTelegram(), code.code);
        if (!alive || r.status === 'pending') return;
        clearInterval(id);
        setCode(null);
        if (r.status === 'expired') return setMsg('expired');
        await save(await sendTelegramContact(http, state, { chatId: r.chatId, firstName: r.firstName }));
      } catch {
        /* offline: try again */
      }
    }, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [code, state, save]);

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="child-telegram" data-connected={connected === null ? undefined : String(connected)}>
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="phone" size={20} /> {t('title')}
      </h3>
      <p className="text-sm">{t('body', { parent })}</p>
      <p className="rounded-xl border-2 border-amber-600 bg-amber-50 p-2 text-sm text-amber-950">{t('privacy')}</p>
      {connected === false && <p className="font-semibold text-red-800">{t('notConnected')}</p>}
      {state.tgLinked && (
        <p className="font-semibold text-green-800" data-testid="child-telegram-linked">
          {t('linked', { parent })}
        </p>
      )}
      {connected && !code && (
        <button
          type="button"
          data-testid="child-telegram-link"
          className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white"
          onClick={async () => {
            try {
              setMsg(null);
              setSvg('');
              const s = await loadTelegram();
              setCode(await createLinkCode({ ...s, displayName: parent || 'Nirapod' }, locale));
            } catch {
              setMsg('failed');
            }
          }}
        >
          {state.tgLinked ? t('again') : t('button')}
        </button>
      )}
      {code && (
        <div className="space-y-2 rounded-xl border-2 border-teal-700 p-3" data-testid="child-telegram-code" data-link={code.link}>
          {svg && <div role="img" aria-label={t('qr')} className="mx-auto w-40 max-w-full [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />}
          <a href={code.link} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center rounded-xl border-2 border-teal-800 px-2 font-bold text-teal-900">
            {t('open')}
          </a>
          <p className="text-sm text-slate-700">{t('waiting')}</p>
        </div>
      )}
      {msg && (
        <p role="status" className="text-red-800">
          {t(msg)}
        </p>
      )}
    </section>
  );
}
