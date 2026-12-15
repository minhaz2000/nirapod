'use client';

import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import type { RefillNotice } from '@/lib/family/client';
import OrderComingSoon from './OrderComingSoon';

/** Child's phone: "Amma's Comet 500 mg: about 4 days left", with "Order — Coming soon". */
export default function RefillNotices({ notices, parentLabel }: { notices: RefillNotice[]; parentLabel: string }) {
  const t = useTranslations('family.refill');
  const format = useFormatter();
  if (!notices.length) return null;
  return (
    <section className="space-y-2 rounded-2xl border-l-8 border-amber-600 bg-amber-50 p-4 text-amber-950 shadow-sm" data-testid="refill-notices">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="pill" size={20} /> {t('memberTitle')}
      </h3>
      <ul className="space-y-1">
        {notices.slice(0, 3).map((n) => (
          <li key={n.id} data-testid="refill-notice" data-days={n.daysLeft}>
            <p className="font-semibold">{t('memberAlert', { parent: parentLabel, brand: n.brand, strength: n.strength, days: n.daysLeft })}</p>
            <p className="text-sm">{format.dateTime(new Date(n.at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
          </li>
        ))}
      </ul>
      <p className="text-sm">{t('pharmacist')}</p>
      <OrderComingSoon />
    </section>
  );
}
