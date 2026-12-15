/**
 * Family Plan (Premium). Status is what we tell judges and users honestly: "ready" (live), "in progress" or
 * "coming soon". Pairing and emergency alerts to family are free for everyone (safety rule 11); the other live
 * features are Premium behind the subscription stub (no payment yet) — demo mode unlocks them.
 */
import type { IconName } from '@/components/Icon';

export type FamilyStatus = 'live' | 'progress' | 'soon';

export const FAMILY_FEATURES = [
  { id: 'checkin', icon: 'check', status: 'live' },
  { id: 'voice', icon: 'mic', status: 'live' },
  { id: 'remote', icon: 'users', status: 'progress' },
  { id: 'refill', icon: 'pill', status: 'live' },
  { id: 'emergency', icon: 'ambulance', status: 'live' },
  { id: 'plate', icon: 'plate', status: 'soon' },
  { id: 'visit', icon: 'doc', status: 'soon' },
  { id: 'story', icon: 'chart', status: 'live' },
] as const satisfies ReadonlyArray<{ id: string; icon: IconName; status: FamilyStatus }>;

export type FamilyFeatureId = (typeof FAMILY_FEATURES)[number]['id'];

/** Live now: pairing, "I'm fine today" check-in, emergency alerts, voice reminders, refill alerts, monthly summary. */
export const FAMILY_PLAN_LIVE = true;

/** Free for everyone, Premium or not (rule 11: emergency is never behind a paywall). */
export const FAMILY_FREE_FEATURES: readonly FamilyFeatureId[] = ['emergency'];

/** The subscription is a stub (no payment yet), so Premium is active only in demo mode. */
export function familyPremiumActive(opts: { demoMode: boolean }): boolean {
  return opts.demoMode;
}

export function familyFeatureUnlocked(id: FamilyFeatureId, opts: { demoMode: boolean }): boolean {
  return FAMILY_FREE_FEATURES.includes(id) || familyPremiumActive(opts);
}
