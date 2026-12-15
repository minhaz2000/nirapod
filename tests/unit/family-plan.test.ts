import { describe, expect, it } from 'vitest';
import bn from '@/messages/bn.json';
import en from '@/messages/en.json';
import { FREE_AFTER_TRIAL, TRIAL_DAYS, tabLocked, trialDaysLeft, trialEnded, type DiabetesTab } from '@/lib/diabetes/trial';
import { FAMILY_FEATURES, FAMILY_FREE_FEATURES, FAMILY_PLAN_LIVE, familyFeatureUnlocked, familyPremiumActive } from '@/lib/premium/family';
import { CHECKIN_DEADLINE_DEFAULT, FAMILY_MAX_DEVICES, RELAY_SIZE_LIMITS, RELAY_TTL_SECONDS } from '@/config/family';
import { readFileSync } from 'node:fs';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26);

describe('Family Plan feature list', () => {
  it('has the 8 features in order', () => {
    expect(FAMILY_FEATURES.map((f) => f.id)).toEqual(['checkin', 'voice', 'remote', 'refill', 'emergency', 'plate', 'visit', 'story']);
  });

  it('1 and 5 are live; 2 and 3 are "in progress"; 4, 6, 7 and 8 are "coming soon"', () => {
    const byNumber = (status: string) => FAMILY_FEATURES.flatMap((f, i) => (f.status === status ? [i + 1] : []));
    expect(byNumber('live')).toEqual([1, 5]);
    expect(byNumber('progress')).toEqual([2, 3]);
    expect(byNumber('soon')).toEqual([4, 6, 7, 8]);
    expect(FAMILY_PLAN_LIVE).toBe(true);
  });

  it('rule 11: emergency alerts to family are free; other live features need Premium (demo mode unlocks them)', () => {
    expect(FAMILY_FREE_FEATURES).toEqual(['emergency']);
    expect(familyFeatureUnlocked('emergency', { demoMode: false })).toBe(true);
    expect(familyFeatureUnlocked('checkin', { demoMode: false })).toBe(false);
    expect(familyFeatureUnlocked('checkin', { demoMode: true })).toBe(true);
    expect(familyPremiumActive({ demoMode: false })).toBe(false);
  });

  it('rule 12: thresholds in config/family.ts carry the review header', () => {
    expect(readFileSync('config/family.ts', 'utf8')).toMatch(/NEEDS CLINICIAN REVIEW/);
    expect(CHECKIN_DEADLINE_DEFAULT).toMatch(/^\d\d:\d\d$/);
    expect(FAMILY_MAX_DEVICES).toBe(5);
    expect(RELAY_TTL_SECONDS).toBe(7 * 24 * 3600);
    expect(RELAY_SIZE_LIMITS).toEqual({ text: 16 * 1024, audio: 600 * 1024 });
  });

  it('every feature has a title and a one-line description in Bangla and English', () => {
    for (const m of [en, bn]) {
      for (const f of FAMILY_FEATURES) {
        const entry = m.family.features[f.id];
        expect(entry.title.length, f.id).toBeGreaterThan(0);
        expect(entry.desc, f.id).not.toMatch(/\n/);
      }
    }
  });

  it('labels and prices are honest in both languages', () => {
    expect(en.family.status).toEqual({ live: 'Ready', progress: 'In progress', soon: 'Coming soon' });
    expect(bn.family.status).toEqual({ live: 'চালু', progress: 'কাজ চলছে', soon: 'শীঘ্রই আসছে' });
    expect(en.family.privacy.body).toBe(
      'Family Plan is opt-in. Shared items are encrypted on the phone with a family key that the server never sees. The server holds only ciphertext, deleted after 7 days or once every paired device has received it. Skin photos are never shared.',
    );
    expect(en.family.notify.ios).toContain('iOS 16.4');
    expect(en.family.hub.notConnected).toBe('Family sharing is not connected yet.');
    expect(en.family.title).toBe('Family Plan');
    expect(bn.family.title).toBe('পরিবার প্ল্যান');
    expect(en.family.preview.label).toBe('Preview — sample, not live yet');
    expect(en.family.price.line).toBe('Planned price: about BDT 99–149 per month');
    expect(en.family.price.notYet).toBe('Not available yet');
    expect(en.diabetes.premium.subscribe).toBe('Coming soon');
    // No message offers a working subscription or sign-up.
    const values = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(values));
    for (const v of values(en)) expect(v).not.toMatch(/\b(subscribe|sign up|buy now)\b/i);
  });

  it('the after-visit summary only shows changes and never advises (rule 3)', () => {
    for (const m of [en, bn]) {
      const all = Object.values(m.family.sample.visit).join(' ');
      expect(all).not.toMatch(/\b(stop|start|increase|reduce|switch)\b/i);
    }
  });
});

describe('trial gating', () => {
  const tabs: DiabetesTab[] = ['meal', 'glucose', 'patterns', 'medicines', 'care', 'more'];

  it('lasts 7 weeks', () => {
    expect(TRIAL_DAYS).toBe(49);
    expect(trialDaysLeft(NOW - 10 * DAY, NOW)).toBe(39);
    expect(trialDaysLeft(undefined, NOW)).toBeNull();
    expect(trialEnded(NOW - 48 * DAY, NOW)).toBe(false);
    expect(trialEnded(NOW - 49 * DAY, NOW)).toBe(true);
  });

  it('during the trial nothing is locked', () => {
    for (const tab of tabs) expect(tabLocked(tab, NOW - 5 * DAY, NOW), tab).toBe(false);
    for (const tab of tabs) expect(tabLocked(tab, undefined, NOW), tab).toBe(false);
  });

  it('after the trial the plate signal and sugar entry (with low-sugar help) stay free', () => {
    expect(FREE_AFTER_TRIAL).toEqual(['meal', 'glucose']);
    const start = NOW - 60 * DAY;
    expect(tabLocked('meal', start, NOW)).toBe(false);
    expect(tabLocked('glucose', start, NOW)).toBe(false);
    for (const tab of ['patterns', 'medicines', 'care', 'more'] as const) expect(tabLocked(tab, start, NOW), tab).toBe(true);
  });
});

describe('family wording (rules 1 and 3)', () => {
  const values = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(values));
  it('alerts never state a diagnosis and never advise a medicine or dose', () => {
    for (const m of [en, bn]) {
      const all = values({ alert: m.family.alert, checkin: m.family.checkin, hub: m.family.hub, banner: m.family.banner, notify: m.family.notify }).join(' ');
      expect(all).not.toMatch(/\byou have\b|\bhas (?:diabetes|hypoglyc)|\bdiagnos/i);
      expect(all).not.toMatch(/\b(dose|insulin|tablet|stop taking|increase|reduce)\b/i);
      expect(all).not.toMatch(/ডোজ|ইনসুলিন|ওষুধ বন্ধ/);
    }
    expect(en.family.alert.title).toBe('{parent} may need help');
  });
});
