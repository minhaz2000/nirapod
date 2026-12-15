'use client';

import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { GLUCOSE_CONFIG } from '@/config/glucose';
import type { MonthlySummary } from '@/lib/family/summary';
import { formatGlucose, type GlucoseUnit } from '@/lib/rules/glucose';

interface Props {
  summary: MonthlySummary;
  unit: GlucoseUnit;
  title: string;
}

const unitLabel = (u: GlucoseUnit) => (u === 'mmol' ? 'mmol/L' : 'mg/dL');

/** Numbers only (check-ins, average sugar, low readings, doses taken) + "Show this to your doctor". No other advice. */
export default function MonthlySummaryCard({ summary: s, unit, title }: Props) {
  const t = useTranslations('family.summary');
  const format = useFormatter();
  const day = (ms: number) => format.dateTime(new Date(ms), { day: 'numeric', month: 'short' });
  const rows: Array<[string, string, string]> = [
    ['checkins', t('checkins'), t('ofDays', { n: s.checkinDays, days: s.days })],
    [
      'glucose',
      t('glucoseAvg'),
      s.glucose.avgMmol === null ? t('noReadings') : `${formatGlucose(s.glucose.avgMmol, unit)} ${unitLabel(unit)} · ${t('glucoseCount', { n: s.glucose.count })}`,
    ],
    ['lows', t('lows', { low: `${formatGlucose(GLUCOSE_CONFIG.hypoglycaemiaBelowMmol, unit)} ${unitLabel(unit)}` }), String(s.glucose.lows)],
    ['doses', t('doses'), s.doses.scheduled ? t('ofTotal', { n: s.doses.taken, total: s.doses.scheduled }) : t('noDoses')],
  ];
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" data-testid="monthly-summary" data-month={s.month}>
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="chart" size={20} /> {title}
      </h3>
      <p className="text-sm text-slate-700">{t('period', { from: day(s.from), to: day(s.to) })}</p>
      <dl className="divide-y divide-slate-200">
        {rows.map(([id, label, value]) => (
          <div key={id} className="flex items-baseline justify-between gap-3 py-2" data-testid={`summary-${id}`}>
            <dt className="min-w-0">{label}</dt>
            <dd className="shrink-0 text-right font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="font-semibold text-teal-900" data-testid="summary-doctor">
        {t('doctor')}
      </p>
    </section>
  );
}
