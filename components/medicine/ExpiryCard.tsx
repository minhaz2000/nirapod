'use client';

import { useState, type FormEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { EXPIRY } from '@/config/expiry';
import { parseExpiryCode } from '@/lib/ocr/emboss';
import { formatPackDate, type PackDates } from '@/lib/ocr/expiry';
import { expiryStatus } from '@/lib/rules/medicine';

/**
 * Expired / Expires within N months / OK until <month year>. A date from a strip's EMBOSSED code ("E0728") is shown
 * as "Possible expiry: 07/2028 — please check on the strip", never as certain. When no expiry was read: "Expiry date
 * not readable" (never a guess) and a box to type the embossed code, which gets the same expiry check.
 */
export default function ExpiryCard({ dates, today = new Date() }: { dates: PackDates; today?: Date }) {
  const t = useTranslations('medicine.scan.result');
  const format = useFormatter();
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState<PackDates | null>(null);
  const [invalid, setInvalid] = useState(false);
  const shown: PackDates = dates.exp ? dates : (typed ?? dates);
  const e = expiryStatus(shown, today);
  const monthYear = e.status === 'unknown' ? '' : format.dateTime(e.end, { month: 'long', year: 'numeric' });
  const tone = {
    expired: 'border-red-700 bg-red-50 text-red-900',
    expiresSoon: 'border-amber-600 bg-amber-50 text-amber-950',
    ok: 'border-green-700 bg-green-50 text-green-900',
    unknown: 'border-slate-500 bg-slate-50 text-slate-900',
  }[e.status];

  function check(ev: FormEvent) {
    ev.preventDefault();
    const parsed = parseExpiryCode(code);
    setInvalid(!parsed);
    if (parsed) setTyped({ ...dates, exp: parsed.date, expCode: parsed.code });
  }

  return (
    <section
      className={`space-y-1 rounded-2xl border-l-8 p-4 shadow-sm ${tone}`}
      data-testid="result-expiry"
      data-status={e.status}
      data-possible={shown.expCode ? 'true' : undefined}
    >
      <h3 className="text-sm font-semibold uppercase tracking-wide">{t('expiry')}</h3>
      <p className="text-xl font-bold" data-testid="expiry-headline">
        {e.status === 'ok' && t('expiryOk', { date: monthYear })}
        {e.status === 'expiresSoon' && t('expiresSoon', { months: EXPIRY.soonMonths })}
        {e.status === 'expired' && t('expired')}
        {e.status === 'unknown' && t('expiryUnknown')}
      </p>
      {e.status !== 'unknown' && shown.expCode && shown.exp && (
        <p className="font-semibold" data-testid="possible-expiry">
          {t('possibleExpiry', { date: formatPackDate(shown.exp) })}
          {typed && !dates.exp && <span className="block text-sm font-normal">{t('code.typedNote', { code: shown.expCode })}</span>}
        </p>
      )}
      {e.status !== 'unknown' && !shown.expCode && <p>{t('expiryDate', { date: monthYear })}</p>}
      {e.status === 'expired' && <p className="font-semibold">{t('expiredAdvice')}</p>}
      {!dates.exp && (
        <form onSubmit={check} className="space-y-2 pt-2" data-testid="emboss-code-form">
          <label htmlFor="emboss-code" className="block text-sm">
            {t('code.label')}
          </label>
          <div className="flex gap-2">
            <input
              id="emboss-code"
              data-testid="emboss-code-input"
              value={code}
              onChange={(ev) => setCode(ev.target.value)}
              placeholder={t('code.placeholder')}
              autoComplete="off"
              autoCapitalize="characters"
              className="min-h-12 min-w-0 flex-1 rounded-xl border-2 border-slate-400 bg-white px-3 text-lg text-slate-900"
            />
            <button type="submit" data-testid="emboss-code-check" className="min-h-12 rounded-xl bg-teal-800 px-4 font-bold text-white">
              {t('code.check')}
            </button>
          </div>
          {invalid && (
            <p role="alert" className="text-sm font-semibold text-red-800" data-testid="emboss-code-invalid">
              {t('code.invalid')}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
