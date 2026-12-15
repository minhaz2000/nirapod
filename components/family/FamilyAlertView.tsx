'use client';

import { useEffect, useId, useRef } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import type { FamilyAlert } from '@/lib/family/client';
import { hospitalsSearchUrl, locationLink } from '@/lib/emergency/location';

interface Props {
  alert: FamilyAlert;
  parentLabel: string;
  parentPhone?: string;
  onSeen: () => void;
  /** Inside the demo phone frame instead of full screen. */
  embedded?: boolean;
}

const btn = 'flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl px-4 text-lg font-bold';

/** Child's phone: full-screen alert when the parent taps Call 999 or saves a low blood sugar reading. */
export default function FamilyAlertView({ alert, parentLabel, parentPhone, onSeen, embedded }: Props) {
  const t = useTranslations('family.alert');
  const te = useTranslations('emergency');
  const format = useFormatter();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const time = format.dateTime(new Date(alert.at), { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
  const coords = alert.location ? { latitude: alert.location.lat, longitude: alert.location.lng } : null;

  useEffect(() => {
    if (embedded) return;
    titleRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [embedded]);

  return (
    <div
      role="alertdialog"
      aria-modal={embedded ? undefined : true}
      aria-labelledby={titleId}
      data-testid="family-alert"
      data-event={alert.event}
      className={embedded ? 'space-y-3 rounded-2xl bg-red-700 p-3 text-white' : 'fixed inset-0 z-[70] overflow-y-auto bg-red-700 text-white'}
    >
      <div className={embedded ? 'space-y-3' : 'mx-auto flex min-h-full max-w-md flex-col gap-4 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]'}>
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="text-2xl leading-tight font-bold outline-none">
          <Icon name="alert" size={28} className="mr-2 align-[-4px]" />
          {t('title', { parent: parentLabel })}
        </h2>
        <p className="text-lg" data-testid="family-alert-text">
          {t(alert.event, { parent: parentLabel, time })}
        </p>
        <p className="text-sm text-red-50">{t('note')}</p>
        {parentPhone && (
          <a href={`tel:${parentPhone}`} data-testid="family-alert-call-parent" className={`${btn} bg-white text-red-800`}>
            <Icon name="phone" size={24} /> {t('call', { parent: parentLabel })}
          </a>
        )}
        <a href="tel:999" data-testid="family-alert-call-999" className={`${btn} border-2 border-white text-white`}>
          <Icon name="phone" size={24} /> {te('call999')}
        </a>
        {coords ? (
          <a href={locationLink(coords)} target="_blank" rel="noopener noreferrer" data-testid="family-alert-location" className={`${btn} border-2 border-white text-white`}>
            <Icon name="share" size={22} /> {t('location', { parent: parentLabel })}
          </a>
        ) : (
          <p className="text-sm text-red-50" data-testid="family-alert-no-location">
            {t('noLocation')}
          </p>
        )}
        <a href={hospitalsSearchUrl(coords)} target="_blank" rel="noopener noreferrer" data-testid="family-alert-hospitals" className={`${btn} border-2 border-white text-white`}>
          <Icon name="hospital" size={22} /> {coords ? t('hospitalsNear', { parent: parentLabel }) : t('hospitals')}
        </a>
        <button type="button" onClick={onSeen} data-testid="family-alert-seen" className={`${btn} bg-red-950 text-white`}>
          {t('seen')}
        </button>
      </div>
    </div>
  );
}
