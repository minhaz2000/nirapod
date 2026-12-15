'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { sendCheckin } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import { familyPremiumActive } from '@/lib/premium/family';
import { useFamily } from './useFamily';

/** Parent's home screen: one big "I'm fine today" button (shown once a family phone is paired). */
export default function CheckinButton() {
  const t = useTranslations('family.checkin');
  const format = useFormatter();
  const { ready, state, connected, demoMode, save } = useFamily();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!ready || !connected || !state || state.role !== 'parent' || !Object.keys(state.members ?? {}).length) return null;
  if (!familyPremiumActive({ demoMode })) return null;
  const sentToday = state.lastCheckinSentAt && new Date(state.lastCheckinSentAt).toDateString() === new Date().toDateString();
  return (
    <section className="space-y-2" data-testid="checkin-home">
      <button
        type="button"
        disabled={busy}
        data-testid="checkin-button"
        onClick={async () => {
          setBusy(true);
          try {
            await save(await sendCheckin(http, state));
            setFailed(false);
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
        className="flex min-h-24 w-full items-center justify-center gap-3 rounded-3xl bg-green-700 px-4 text-2xl font-bold text-white shadow-md hover:bg-green-800 disabled:opacity-70"
      >
        <Icon name="check" size={34} /> {t('button')}
      </button>
      <p role="status" className="text-center text-slate-700" data-testid="checkin-sent">
        {failed ? t('failed') : sentToday ? t('sent', { time: format.dateTime(new Date(state.lastCheckinSentAt!), { hour: 'numeric', minute: '2-digit' }) }) : t('hint')}
      </p>
    </section>
  );
}
