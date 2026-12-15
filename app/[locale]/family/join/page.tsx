import { use } from 'react';
import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import PageShell from '@/components/PageShell';
import JoinFamily from '@/components/family/JoinFamily';

export default function JoinFamilyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations('family.join');
  return (
    <PageShell title={t('title')}>
      <JoinFamily />
    </PageShell>
  );
}
