/** Skin guidance levels (deterministic) and the wording rules for the skin screen in both languages. */
import { describe, expect, it } from 'vitest';
import bn from '@/messages/bn.json';
import en from '@/messages/en.json';
import { SKIN_WARNING_SIGN_IDS } from '@/config/skin-warning-signs';
import { skinGuidance } from '@/lib/rules/skin-guidance';

describe('three-level guidance', () => {
  it('possible scabies, possible other skin condition and not sure → see a doctor soon', () => {
    expect(skinGuidance('scabies').level).toBe('doctorSoon');
    expect(skinGuidance('other_skin').level).toBe('doctorSoon');
    expect(skinGuidance('not_sure').level).toBe('doctorSoon');
  });
  it('healthy with no warning sign → home care', () => {
    expect(skinGuidance('healthy')).toEqual({ level: 'homeCare', warningSigns: [] });
    expect(skinGuidance('healthy', { highFever: false, babyUnderOne: false }).level).toBe('homeCare');
  });
  it('any warning sign → go to hospital now, whatever the photo shows', () => {
    for (const id of SKIN_WARNING_SIGN_IDS) {
      for (const result of ['healthy', 'scabies', 'other_skin', 'not_sure'] as const) {
        expect(skinGuidance(result, { [id]: true })).toEqual({ level: 'hospitalNow', warningSigns: [id] });
      }
    }
  });
  it('lists every "yes" sign in checklist order', () => {
    expect(skinGuidance('scabies', { weakOrConfused: true, highFever: true }).warningSigns).toEqual(['highFever', 'weakOrConfused']);
  });
  it('the warning-sign list is the one from config (needs clinician review)', () => {
    expect(SKIN_WARNING_SIGN_IDS).toEqual(['highFever', 'spreadingPusOrPainfulSwelling', 'babyUnderOne', 'weakOrConfused']);
  });
});

function flatten(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

describe('skin wording (rules 1 and 3) in both languages', () => {
  const enSkin = flatten(en.skin);
  const bnSkin = flatten(bn.skin);
  const FORBIDDEN_EN = [/you have scabies/i, /you are infected/i, /you have (?:a |an )?(?:skin )?(?:disease|infection)/i, /\bdiagnos(?:is|ed) (?:of|with) scabies/i];
  const FORBIDDEN_BN = [/আপনার\s*(?:স্ক্যাবিস|খোস[\s-]*পাঁচড়া|চর্মরোগ|সংক্রমণ)\s*(?:হয়েছে|আছে)/, /আপনি\s*সংক্রমিত/, /আপনার\s*চামড়ায়\s*সংক্রমণ\s*হয়েছে/];
  const MEDICINE = /\b(?:permethrin|ivermectin|benzyl benzoate|cream|ointment|tablet|dose|mg)\b|পারমেথ্রিন|আইভারমেকটিন|মলম|ট্যাবলেট|ডোজ/i;

  it('both languages have the same skin keys', () => {
    expect(Object.keys(bnSkin).sort()).toEqual(Object.keys(enSkin).sort());
  });
  it('never states a diagnosis', () => {
    for (const [k, v] of Object.entries(enSkin)) for (const re of FORBIDDEN_EN) expect(v, k).not.toMatch(re);
    for (const [k, v] of Object.entries(bnSkin)) for (const re of FORBIDDEN_BN) expect(v, k).not.toMatch(re);
  });
  it('results say "possible" / "may", and the disclaimer is there', () => {
    expect(enSkin['result.label.scabies']).toMatch(/^Possible scabies/);
    expect(enSkin['result.label.other_skin']).toMatch(/possible/i);
    expect(enSkin['aid']).toBe('This is a screening aid, not a diagnosis. Your photo stays on your phone.');
    expect(bnSkin['result.label.scabies']).toMatch(/সম্ভাব্য|হতে পারে/);
  });
  it('never names or doses a medicine (rule 3)', () => {
    for (const [k, v] of Object.entries({ ...enSkin, ...bnSkin })) expect(v, k).not.toMatch(MEDICINE);
  });
  it('the healthy guidance says what was asked', () => {
    expect(enSkin['guidance.homeCare.body']).toContain('No scabies signs were found by this screening');
    expect(enSkin['guidance.homeCare.body']).toMatch(/if itching continues, see a doctor/i);
  });
});
