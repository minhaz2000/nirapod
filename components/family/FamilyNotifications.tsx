'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { savePush, type FamilyState } from '@/lib/family/client';
import { fromB64url } from '@/lib/family/crypto';
import { http } from '@/lib/family/local';

/** Notification wording for the service worker, in the user's language (the push itself carries no text). */
export function familyTexts(t: (k: string) => string, locale: string) {
  return {
    type: 'family-texts',
    title: t('pushTitle'),
    body: t('pushBody'),
    urgentTitle: t('pushUrgentTitle'),
    urgentBody: t('pushUrgentBody'),
    voiceBody: t('pushVoiceBody'),
    messageBody: t('pushMessageBody'),
    open: t('pushOpen'),
    locale: locale === 'en' ? 'en' : 'bn',
  };
}

type PushState = 'checking' | 'off' | 'on' | 'denied' | 'unsupported';

/**
 * Web Push for family items. The push itself says only "new item" (or "urgent"); the phone then fetches and
 * decrypts. The notification wording is passed to the service worker in the user's language.
 */
export default function FamilyNotifications({ state, vapidPublicKey }: { state: FamilyState; vapidPublicKey: string | null }) {
  const t = useTranslations('family.notify');
  const locale = useLocale();
  const [status, setStatus] = useState<PushState>('checking');

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!vapidPublicKey || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return 'unsupported';
      reg.active?.postMessage(familyTexts(t, locale));
      if (Notification.permission === 'denied') return 'denied';
      return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
    })().then(
      (s) => alive && setStatus(s as PushState),
      () => alive && setStatus('unsupported'),
    );
    return () => {
      alive = false;
    };
  }, [vapidPublicKey, t, locale]);

  async function turnOn() {
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setStatus('denied');
      const reg = await navigator.serviceWorker.ready;
      reg.active?.postMessage(familyTexts(t, locale));
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(vapidPublicKey!) }));
      await savePush(http, state, sub.toJSON());
      setStatus('on');
    } catch {
      setStatus('unsupported');
    }
  }

  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" data-testid="family-notify" data-status={status}>
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="bell" size={20} /> {t('title')}
      </h3>
      {status === 'off' && (
        <button type="button" onClick={turnOn} data-testid="notify-on" className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white">
          {t('turnOn')}
        </button>
      )}
      {status === 'on' && <p className="text-green-800">{t('on')}</p>}
      {status === 'denied' && <p>{t('denied')}</p>}
      {status === 'unsupported' && <p>{t('unsupported')}</p>}
      <p className="text-sm text-slate-700" data-testid="notify-ios">
        {t('ios')}
      </p>
      <p className="text-sm text-slate-700">{t('pollNote')}</p>
    </section>
  );
}
