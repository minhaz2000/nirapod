'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon, { type IconName } from '@/components/Icon';
import { Link } from '@/i18n/navigation';
import { FAMILY_FEATURES, type FamilyFeatureId, type FamilyStatus } from '@/lib/premium/family';
import FamilyHub, { FAMILY_FEATURE_EVENT } from './FamilyHub';
import FamilyPreview from './FamilyPreviews';
import TelegramAlertCard from './TelegramAlertCard';
import SimpleParent from './SimpleParent';
import { useFamily } from './useFamily';
import { joinRequests } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import { FAMILY_POLL_MS } from '@/config/family';

const BADGE = {
  live: 'bg-green-100 text-green-950 border-green-700',
  progress: 'bg-sky-100 text-sky-950 border-sky-700',
  soon: 'bg-slate-100 text-slate-800 border-slate-500',
} as const;

/** Family Plan: the live features (pairing, check-in, emergency alerts) at the top; the rest are still previews. */
export default function FamilyPlan() {
  const t = useTranslations('family');
  const [open, setOpen] = useState<FamilyFeatureId | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { ready, state, connected } = useFamily();
  // The parent's phone with a family: one simple screen; the rest only after "More".
  const simple = ready && connected && !!state && !state.removed && state.role === 'parent' && Object.keys(state.members ?? {}).length > 0;
  const [more, setMore] = useState(false);
  const [requests, setRequests] = useState(0);

  useEffect(() => {
    const onFeature = () => setMore(true);
    window.addEventListener(FAMILY_FEATURE_EVENT, onFeature);
    return () => window.removeEventListener(FAMILY_FEATURE_EVENT, onFeature);
  }, []);

  useEffect(() => {
    if (!simple || !state) return;
    let alive = true;
    const check = () =>
      joinRequests(http, state).then(
        (r) => alive && setRequests(r.length),
        () => undefined,
      );
    void check();
    const id = setInterval(check, FAMILY_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [simple, state]);
  const pending = requests + (state?.proposals?.length ?? 0);
  const hideRest = simple && !more;
  const openerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      openerRef.current?.focus();
    };
  }, [open]);

  return (
    <div className="space-y-5" data-testid="family-plan" data-simple={String(simple)}>
      {simple && state && (
        <>
          <SimpleParent state={state} pending={pending} onMore={() => setMore(true)} />
          <button
            type="button"
            data-testid="parent-more-toggle"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
            className="min-h-12 w-full rounded-2xl border-2 border-slate-400 bg-white px-4 font-semibold text-slate-800"
          >
            {more ? t('simple.less') : t('simple.more')}
          </button>
        </>
      )}
      <div hidden={hideRest} className="space-y-5" data-testid="family-more">
        <section className="space-y-2 rounded-2xl bg-teal-900 p-4 text-white shadow-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold">
            <Icon name="star" size={16} />
            {t('premium')}
          </span>
          <p className="text-xl font-bold" data-testid="family-headline">
            {t('headline')}
          </p>
          <p className="text-teal-50">{t('intro')}</p>
        </section>

        <FamilyHub />
        <TelegramAlertCard />

        <section className="space-y-3">
          <h2 className="text-lg font-bold">{t('featuresTitle')}</h2>
          <ul className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-2">
            {FAMILY_FEATURES.map((f) => (
              <li key={f.id}>
                {f.status === 'live' ? (
                  <button
                    type="button"
                    data-testid={`family-card-${f.id}`}
                    data-status={f.status}
                    // Opens the feature in the Family hub above, or says clearly why it is not available yet.
                    onClick={() => window.dispatchEvent(new CustomEvent(FAMILY_FEATURE_EVENT, { detail: f.id }))}
                    className="flex h-full min-h-28 w-full flex-col gap-2 rounded-2xl border-2 border-green-700 bg-white p-4 text-left shadow-sm hover:shadow-md focus-visible:outline-4 focus-visible:outline-teal-800"
                  >
                    <CardBody id={f.id} icon={f.icon} status={f.status} cta={t('openLive')} />
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid={`family-card-${f.id}`}
                    data-status={f.status}
                    onClick={(e) => {
                      openerRef.current = e.currentTarget;
                      setOpen(f.id);
                    }}
                    className="flex h-full min-h-28 w-full flex-col gap-2 rounded-2xl bg-white p-4 text-left shadow-sm hover:shadow-md focus-visible:outline-4 focus-visible:outline-teal-800"
                  >
                    <CardBody id={f.id} icon={f.icon} status={f.status} cta={t('open')} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-1 rounded-2xl border-l-4 border-teal-700 bg-teal-50 p-4 text-teal-950" data-testid="family-privacy">
          <h2 className="flex items-center gap-2 font-bold">
            <Icon name="lock" size={18} />
            {t('privacy.title')}
          </h2>
          <p>{t('privacy.body')}</p>
        </section>

        <PriceCard />
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 min-[560px]:items-center" onClick={() => setOpen(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="family-sheet-title"
            data-testid="family-sheet"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-3xl space-y-3 overflow-y-auto overflow-x-hidden rounded-t-3xl bg-white p-4 pb-28 shadow-xl min-[560px]:rounded-3xl"
          >
            <div className="flex items-start justify-between gap-2">
              <h2 id="family-sheet-title" className="text-lg font-bold">
                {t(`features.${open}.title`)}
              </h2>
              <button
                ref={closeRef}
                type="button"
                onClick={() => setOpen(null)}
                data-testid="family-sheet-close"
                aria-label={t('preview.close')}
                className="flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-slate-300"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <p className="rounded-xl border-2 border-amber-600 bg-amber-50 p-2 text-center font-bold text-amber-950" data-testid="not-live-label">
              {t('preview.label')}
            </p>
            <FamilyPreview id={open} />
            <p className="text-sm text-slate-700">{t('preview.note')}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Planned price. The button is never a silent no-op: it says why it cannot be bought yet and how to try Premium. */
function PriceCard() {
  const t = useTranslations('family');
  const [shown, setShown] = useState(false);
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" data-testid="family-price">
      <p className="font-bold">{t('price.line')}</p>
      <p className="inline-block rounded-full bg-slate-200 px-3 py-1 text-sm font-semibold">{t('price.notYet')}</p>
      <button
        type="button"
        data-testid="family-coming-soon"
        aria-expanded={shown}
        onClick={() => setShown(true)}
        className="min-h-12 w-full rounded-xl bg-slate-300 px-4 font-bold text-slate-800"
      >
        {t('price.button')}
      </button>
      {shown && (
        <div role="status" data-testid="family-coming-soon-info" className="space-y-2 rounded-xl border-2 border-amber-600 bg-amber-50 p-3 text-amber-950">
          <p>{t('price.why')}</p>
          <Link href="/settings" className="inline-flex min-h-11 items-center font-semibold text-teal-900 underline underline-offset-4">
            {t('price.openSettings')}
          </Link>
        </div>
      )}
      <p className="text-sm text-slate-700">{t('free')}</p>
    </section>
  );
}

function CardBody({ id, icon, status, cta }: { id: FamilyFeatureId; icon: IconName; status: FamilyStatus; cta: string }) {
  const t = useTranslations('family');
  return (
    <>
      <span className="flex w-full items-start justify-between gap-2">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-900">
          <Icon name={icon} size={26} />
        </span>
        <span className={`rounded-full border px-3 py-1 text-xs font-bold ${BADGE[status]}`} data-testid="family-status">
          {t(`status.${status}`)}
        </span>
      </span>
      <span className="font-bold">{t(`features.${id}.title`)}</span>
      <span className="text-sm text-slate-700">{t(`features.${id}.desc`)}</span>
      <span className="mt-auto text-sm font-semibold text-teal-800 underline underline-offset-4">{cta}</span>
    </>
  );
}
