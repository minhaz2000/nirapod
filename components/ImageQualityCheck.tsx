'use client';

import { useTranslations } from 'next-intl';
import type { QualityIssue } from '@/lib/ai/quality';
import Notice from './Notice';

/** Warns before a model runs on a photo that is too small, dark, bright or blurred (lib/ai/quality.ts). */
export default function ImageQualityCheck({ issues, onRetake, onContinue, namespace = 'skin.quality' }: { issues: QualityIssue[]; onRetake: () => void; onContinue: () => void; namespace?: string }) {
  const t = useTranslations(namespace);
  return (
    <div className="space-y-3" data-testid="quality-issues">
      <Notice tone="warning">
        <p className="font-semibold">{t('title')}</p>
        <ul className="list-disc pl-5">
          {issues.map((i) => (
            <li key={i} data-issue={i}>
              {t(i)}
            </li>
          ))}
        </ul>
      </Notice>
      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
        <button type="button" onClick={onRetake} data-testid="quality-retake" className="min-h-12 rounded-xl bg-teal-800 px-3 font-bold text-white">
          {t('retake')}
        </button>
        <button type="button" onClick={onContinue} data-testid="quality-continue" className="min-h-12 rounded-xl border-2 border-teal-800 px-3 font-bold text-teal-900">
          {t('continue')}
        </button>
      </div>
    </div>
  );
}
