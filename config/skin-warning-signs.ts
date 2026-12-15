/**
 * NEEDS CLINICIAN REVIEW — warning signs asked after a skin screening (Private Skin Screening).
 *
 * Any one of these answered "yes" means "go to hospital now", whatever the photo result. The list is a placeholder
 * based on common guidance for skin infections and must be reviewed by a clinician before use with real patients.
 * User-facing wording lives in messages/{bn,en}.json under skin.warningSigns.<id>.
 */
export const SKIN_WARNING_SIGN_IDS = [
  /** High fever (for example 38.5 °C or more, or the person feels very hot and unwell). */
  'highFever',
  /** Pus that is spreading, or very painful, hot, swollen skin (possible serious infection). */
  'spreadingPusOrPainfulSwelling',
  /** The person with the skin problem is a baby under 1 year old. */
  'babyUnderOne',
  /** The person is very weak, drowsy or confused. */
  'weakOrConfused',
] as const;

export type SkinWarningSignId = (typeof SKIN_WARNING_SIGN_IDS)[number];
