'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import CameraCapture from '@/components/CameraCapture';
import ConfidenceBar from '@/components/ConfidenceBar';
import HeatmapOverlay from '@/components/HeatmapOverlay';
import Icon from '@/components/Icon';
import ImageQualityCheck from '@/components/ImageQualityCheck';
import ModelStatus from '@/components/ModelStatus';
import Notice from '@/components/Notice';
import { SKIN_WARNING_SIGN_IDS } from '@/config/skin-warning-signs';
import type { QualityIssue } from '@/lib/ai/quality';
import { screenSkinPhoto, type SkinOutcome } from '@/lib/ai/skin';
import { skinGuidance, type ScreeningResult, type WarningAnswers } from '@/lib/rules/skin-guidance';
import { getSettings } from '@/lib/store/settings';

type Step =
  | { k: 'idle' }
  | { k: 'checking' }
  | { k: 'quality'; image: ImageBitmap; issues: QualityIssue[] }
  | { k: 'screening' }
  | { k: 'result'; outcome: SkinOutcome; image: ImageBitmap | null; sample: boolean };

/** Fixed sample results for Demo mode: no real (or any) photo is used. */
const SAMPLES: Record<'healthy' | 'scabies' | 'not_sure', SkinOutcome> = {
  healthy: { kind: 'label', label: 'healthy', confidence: 0.91, probs: [0.91, 0.04, 0.05], cam: null, camSize: null },
  scabies: { kind: 'label', label: 'scabies', confidence: 0.84, probs: [0.03, 0.84, 0.13], cam: null, camSize: null },
  not_sure: { kind: 'not_sure', confidence: 0.5, probs: [0.09, 0.41, 0.5] },
};

const resultOf = (o: SkinOutcome): ScreeningResult => (o.kind === 'label' ? o.label : 'not_sure');

/**
 * Private Skin Screening, all on this phone: photo → quality check → on-device model → result with confidence,
 * optional heatmap (possible scabies only), three-level guidance and the warning-sign checklist.
 * The photo is kept only in memory for this screen: no upload (rule 9), no saving.
 */
export default function SkinScreening() {
  const t = useTranslations('skin');
  const [model, setModel] = useState<{ meta: unknown; session: unknown } | null>(null);
  const [step, setStep] = useState<Step>({ k: 'idle' });
  const [showHeat, setShowHeat] = useState(false);
  const [answers, setAnswers] = useState<WarningAnswers>({});
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    getSettings()
      .then((s) => setDemo(s.demoMode))
      .catch(() => undefined);
  }, []);

  async function onPhoto(file: File) {
    const { decodeImage, checkQuality } = await import('@/lib/ocr/canvas');
    const image = await decodeImage(file); // PhotoError → CameraCapture shows the JPG / PNG message
    setStep({ k: 'checking' });
    const report = checkQuality(image);
    if (!report.ok) return setStep({ k: 'quality', image, issues: report.issues });
    await run(image);
  }

  async function run(image: ImageBitmap) {
    if (!model) return setStep({ k: 'result', outcome: { kind: 'model_not_loaded', reason: 'model not ready' }, image, sample: false });
    setStep({ k: 'screening' });
    const outcome = await screenSkinPhoto(image, model.session, model.meta);
    setShowHeat(false);
    setAnswers({});
    setStep({ k: 'result', outcome, image, sample: false });
  }

  function reset() {
    if (step.k === 'result' && step.image) step.image.close();
    if (step.k === 'quality') step.image.close();
    setShowHeat(false);
    setAnswers({});
    setStep({ k: 'idle' });
  }

  const outcome = step.k === 'result' ? step.outcome : null;
  const guidance = outcome && outcome.kind !== 'model_not_loaded' ? skinGuidance(resultOf(outcome), answers) : null;
  const cam = outcome?.kind === 'label' && outcome.label === 'scabies' ? outcome.cam : null;

  return (
    <div className="space-y-4" data-testid="skin-screening" data-step={step.k}>
      <ModelStatus name="skin" onReady={(meta, session) => setModel({ meta, session })} />

      {step.k === 'idle' && (
        <div className="space-y-3">
          <CameraCapture label={t('takePhoto')} onCapture={onPhoto} livePreview />
          <p className="text-sm text-slate-700">{t('tips')}</p>
          {demo && (
            <div className="space-y-2 rounded-2xl border-2 border-dashed border-teal-700 p-3" data-testid="skin-demo">
              <p className="font-semibold">{t('demo.title')}</p>
              <div className="grid grid-cols-1 gap-2">
                {(Object.keys(SAMPLES) as Array<keyof typeof SAMPLES>).map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-testid={`skin-sample-${k}`}
                    onClick={() => {
                      setAnswers({});
                      setStep({ k: 'result', outcome: SAMPLES[k], image: null, sample: true });
                    }}
                    className="min-h-11 rounded-xl border-2 border-teal-800 px-3 text-left font-semibold text-teal-900"
                  >
                    {t(`demo.${k}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {(step.k === 'checking' || step.k === 'screening') && (
        <p role="status" className="rounded-2xl bg-white p-4 font-semibold shadow-sm" data-testid="skin-busy">
          {t(step.k === 'checking' ? 'checking' : 'screening')}
        </p>
      )}

      {step.k === 'quality' && <ImageQualityCheck issues={step.issues} onRetake={reset} onContinue={() => run(step.image)} />}

      {step.k === 'result' && outcome && (
        <div className="space-y-4">
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="skin-result"
            data-kind={outcome.kind}
            data-label={outcome.kind === 'label' ? outcome.label : ''}
            data-probs={outcome.kind === 'model_not_loaded' ? '' : JSON.stringify(outcome.probs.map((p) => Math.round(p * 1e5) / 1e5))}
            data-cam={cam ? JSON.stringify(Array.from(cam, (v) => Math.round(v * 1e4) / 1e4)) : ''}
          >
            <h2 className="text-sm font-semibold uppercase text-slate-600">{t('result.title')}</h2>
            {step.sample && (
              <p className="rounded-lg bg-amber-100 px-2 py-1 text-sm font-semibold text-amber-950" data-testid="skin-sample-note">
                {t('result.sample')}
              </p>
            )}
            {outcome.kind === 'model_not_loaded' ? (
              <Notice tone="warning">
                <span data-testid="skin-not-loaded">{t('result.notLoaded')}</span>
              </Notice>
            ) : (
              <>
                <p className="text-2xl font-bold text-teal-900" data-testid="skin-result-label">
                  {outcome.kind === 'label' ? t(`result.label.${outcome.label}`) : t('result.notSure')}
                </p>
                <p>{t(`result.detail.${outcome.kind === 'label' ? outcome.label : 'not_sure'}`)}</p>
                <ConfidenceBar value={outcome.confidence} />
              </>
            )}
            {step.image && (
              <div className="space-y-2">
                <HeatmapOverlay image={step.image} cam={cam} camSize={outcome.kind === 'label' ? outcome.camSize : null} show={showHeat && Boolean(cam)} alt={showHeat && cam ? t('result.heatmapAlt') : t('result.photoAlt')} />
                {cam && (
                  <>
                    <button
                      type="button"
                      aria-pressed={showHeat}
                      onClick={() => setShowHeat((v) => !v)}
                      data-testid="heatmap-toggle"
                      className="min-h-11 w-full rounded-xl border-2 border-teal-800 px-3 font-semibold text-teal-900"
                    >
                      {showHeat ? t('result.heatmapHide') : t('result.heatmapShow')}
                    </button>
                    {showHeat && <p className="text-sm text-slate-700">{t('result.heatmapNote')}</p>}
                  </>
                )}
              </div>
            )}
            <p className="text-sm font-semibold text-slate-800" data-testid="skin-aid-result">
              {t('aid')}
            </p>
          </section>

          {guidance && (
            <>
              <section
                className={`space-y-2 rounded-2xl border-l-8 p-4 shadow-sm ${
                  guidance.level === 'hospitalNow' ? 'border-red-700 bg-red-50 text-red-950' : guidance.level === 'doctorSoon' ? 'border-amber-600 bg-amber-50 text-amber-950' : 'border-green-700 bg-green-50 text-green-950'
                }`}
                data-testid="skin-guidance"
                data-level={guidance.level}
              >
                <h2 className="text-sm font-semibold uppercase">{t('guidance.title')}</h2>
                <p className="text-xl font-bold">{t(`guidance.${guidance.level}.title`)}</p>
                <p>{t(`guidance.${guidance.level}.body`)}</p>
                {guidance.level === 'hospitalNow' && (
                  <>
                    <p className="font-semibold">{t('guidance.hospitalNow.signs')}</p>
                    <ul className="list-disc pl-5">
                      {guidance.warningSigns.map((id) => (
                        <li key={id}>{t(`warningSigns.${id}`)}</li>
                      ))}
                    </ul>
                    <Link href="/emergency" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-red-700 px-3 font-bold text-white">
                      <Icon name="phone" size={20} />
                      {t('guidance.hospitalNow.emergency')}
                    </Link>
                  </>
                )}
              </section>

              <fieldset className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" data-testid="skin-warning-signs">
                <legend className="sr-only">{t('warning.title')}</legend>
                <p className="font-bold" aria-hidden="true">
                  {t('warning.title')}
                </p>
                <p className="text-sm text-slate-700">{t('warning.hint')}</p>
                <ul className="space-y-2">
                  {SKIN_WARNING_SIGN_IDS.map((id) => (
                    <li key={id} className="flex flex-col gap-2 min-[400px]:flex-row min-[400px]:items-center min-[400px]:justify-between" data-testid={`warning-${id}`}>
                      <span>{t(`warningSigns.${id}`)}</span>
                      <span className="grid shrink-0 grid-cols-2 gap-2" role="group" aria-label={t(`warningSigns.${id}`)}>
                        {([true, false] as const).map((v) => (
                          <button
                            key={String(v)}
                            type="button"
                            aria-pressed={answers[id] === v}
                            data-testid={`warning-${id}-${v ? 'yes' : 'no'}`}
                            onClick={() => setAnswers((a) => ({ ...a, [id]: v }))}
                            className={`min-h-11 min-w-16 rounded-lg border-2 px-3 font-semibold ${answers[id] === v ? (v ? 'border-red-700 bg-red-700 text-white' : 'border-teal-800 bg-teal-800 text-white') : 'border-slate-400 text-slate-800'}`}
                          >
                            {t(v ? 'warning.yes' : 'warning.no')}
                          </button>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </fieldset>
            </>
          )}

          <button type="button" onClick={reset} data-testid="skin-another" className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white">
            {t('result.another')}
          </button>
        </div>
      )}
    </div>
  );
}
