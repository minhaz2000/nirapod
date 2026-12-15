'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { checkinStatus } from '@/lib/family/checkin';

interface Props {
  parentLabel: string;
  parentPhone?: string;
  lastCheckinAt?: number;
  deadline: string;
}

const TONE = {
  done: 'border-green-700 bg-green-50 text-green-950',
  waiting: 'border-slate-400 bg-white text-slate-900',
  missed: 'border-red-700 bg-red-50 text-red-950',
} as const;

/** Child's phone: green tick after today's check-in, or an alert if none by the parent's chosen time. */
export default function CheckinStatusCard({ parentLabel, parentPhone, lastCheckinAt, deadline }: Props) {
  const t = useTranslations('family.checkin');
  const format = useFormatter();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const status = checkinStatus(lastCheckinAt, deadline, now);
  const time = lastCheckinAt ? format.dateTime(new Date(lastCheckinAt), { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <section className={`space-y-2 rounded-2xl border-l-8 p-4 shadow-sm ${TONE[status]}`} data-testid="checkin-status" data-status={status}>
      <h3 className="font-bold">{t('statusTitle', { parent: parentLabel })}</h3>
      <p className="flex items-center gap-2 text-lg font-semibold">
        {status === 'done' && <Icon name="check" size={28} className="shrink-0 text-green-800" />}
        {status === 'missed' && <Icon name="alert" size={26} className="shrink-0 text-red-800" />}
        <span>{t(status, { parent: parentLabel, time, deadline })}</span>
      </p>
      {status === 'missed' && parentPhone && (
        <a href={`tel:${parentPhone}`} data-testid="checkin-call-parent" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-red-700 px-4 font-bold text-white">
          <Icon name="phone" size={22} /> {t('call', { parent: parentLabel })}
        </a>
      )}
    </section>
  );
}
