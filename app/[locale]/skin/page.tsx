import { use } from 'react';
import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import PageShell from '@/components/PageShell';
import Notice from '@/components/Notice';
import Icon from '@/components/Icon';
import SkinScreening from '@/components/skin/SkinScreening';

export default function SkinPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations('skin');
  return (
    <PageShell title={t('title')}>
      <Notice>
        <Icon name="lock" size={18} className="mr-2 align-[-3px]" />
        <span data-testid="skin-aid">{t('aid')}</span>
      </Notice>
      <p>{t('intro')}</p>
      <SkinScreening />
      <p className="text-sm text-slate-700">{t('disclaimer')}</p>
    </PageShell>
  );
}
