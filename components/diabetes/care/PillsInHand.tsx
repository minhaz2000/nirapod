'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Notice from '@/components/Notice';
import OrderComingSoon from '@/components/family/OrderComingSoon';
import { parsePills, perDose, refillStatus } from '@/lib/care/refill';
import { setPillsInHand } from '@/lib/store/care';
import type { MedicinePlan } from '@/lib/store/db';

/**
 * Pills in hand for one medicine: the user types the count and how many they take each time (only for counting).
 * Each dose marked taken lowers it; when it runs low, a warning shows here (and the family is told — Family Plan).
 */
export default function PillsInHand({ plan, onSaved }: { plan: MedicinePlan; onSaved: () => void }) {
  const t = useTranslations('diabetes.medicines');
  const [pills, setPills] = useState(plan.pillsLeft != null ? String(plan.pillsLeft) : '');
  const [each, setEach] = useState(String(perDose(plan)));
  const [msg, setMsg] = useState<'saved' | 'bad' | null>(null);
  const status = refillStatus(plan);
  const field = 'mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg';

  return (
    <div className="space-y-2 border-t border-slate-200 pt-2" data-testid="pills-in-hand">
      <p className="font-semibold">{t('pillsTitle')}</p>
      {status && (
        <p className="text-sm font-semibold" data-testid="pills-left" data-days={status.daysLeft ?? ''}>
          {status.daysLeft === null ? t('pillsLeftNoDays', { pills: status.pillsLeft }) : t('pillsLeft', { pills: status.pillsLeft, days: status.daysLeft })}
        </p>
      )}
      {status?.low && (
        <div className="space-y-2" data-testid="pills-low">
          <Notice tone="warning">{t('pillsLow', { days: status.daysLeft ?? 0 })}</Notice>
          <OrderComingSoon />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm">
          {t('pillsInput')}
          <input inputMode="decimal" value={pills} onChange={(e) => setPills(e.target.value)} className={field} data-testid="pills-input" />
        </label>
        <label className="block text-sm">
          {t('perDose')}
          <input inputMode="decimal" value={each} onChange={(e) => setEach(e.target.value)} className={field} data-testid="pills-per-dose" />
        </label>
      </div>
      <p className="text-xs text-slate-700">{t('pillsHint')}</p>
      <button
        type="button"
        data-testid="pills-save"
        className="min-h-11 rounded-xl border-2 border-teal-800 px-4 font-semibold text-teal-900"
        onClick={async () => {
          const n = parsePills(pills);
          const e = parsePills(each);
          if (n === null || e === null || e <= 0) return setMsg('bad');
          await setPillsInHand(plan.id!, n, e);
          setMsg('saved');
          onSaved();
        }}
      >
        {t('pillsSave')}
      </button>
      {msg && (
        <p role="status" className={msg === 'saved' ? 'text-sm text-green-800' : 'text-sm text-red-800'}>
          {msg === 'saved' ? t('pillsSaved') : t('pillsBad')}
        </p>
      )}
    </div>
  );
}
