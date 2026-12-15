'use client';

import { useTranslations } from 'next-intl';

/** "Order" is not available: a disabled button with a "Coming soon" badge — no ordering, no payment. */
export default function OrderComingSoon() {
  const t = useTranslations('family.refill');
  return (
    <div className="space-y-1">
      <button type="button" disabled data-testid="refill-order" className="flex min-h-12 w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-slate-300 px-4 font-bold text-slate-700">
        {t('order')}
        <span className="rounded-full border border-slate-500 bg-white px-2 py-0.5 text-xs" data-testid="refill-order-soon">
          {t('orderSoon')}
        </span>
      </button>
      <p className="text-sm text-slate-700">{t('orderNote')}</p>
    </div>
  );
}
