/**
 * Three-level guidance after a skin screening — deterministic and pure (no AI):
 *   hospitalNow  — any warning sign answered "yes" (config/skin-warning-signs.ts, needs clinician review);
 *   doctorSoon   — possible scabies, a possible other skin condition, or "not sure";
 *   homeCare     — healthy result with no warning sign: "no scabies signs found by this screening; if itching
 *                  continues, see a doctor".
 * It never names or advises a medicine or a dose (rule 3) and never states a diagnosis (rule 1).
 * Wording: messages/{bn,en}.json under skin.guidance.<level>.
 */
import { SKIN_WARNING_SIGN_IDS, type SkinWarningSignId } from '@/config/skin-warning-signs';

export type GuidanceLevel = 'homeCare' | 'doctorSoon' | 'hospitalNow';
export type ScreeningResult = 'healthy' | 'scabies' | 'other_skin' | 'not_sure';
export type WarningAnswers = Partial<Record<SkinWarningSignId, boolean>>;

export interface SkinGuidance {
  level: GuidanceLevel;
  /** Warning signs answered "yes", in checklist order. */
  warningSigns: SkinWarningSignId[];
}

export function yesSigns(answers: WarningAnswers): SkinWarningSignId[] {
  return SKIN_WARNING_SIGN_IDS.filter((id) => answers[id] === true);
}

export function skinGuidance(result: ScreeningResult, answers: WarningAnswers = {}): SkinGuidance {
  const warningSigns = yesSigns(answers);
  if (warningSigns.length) return { level: 'hospitalNow', warningSigns };
  if (result === 'healthy') return { level: 'homeCare', warningSigns };
  return { level: 'doctorSoon', warningSigns }; // scabies, other_skin, not_sure
}
