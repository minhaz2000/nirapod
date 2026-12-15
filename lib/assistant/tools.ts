/**
 * The assistant's tools: our existing, tested code — never the model's memory.
 * search_medicine (fuzzy brand + generic, Bangla-friendly), alternatives (exact generic + strength + form, rule 10),
 * duplicate generics (prescription rules), expiry check (labelled dates only), report explanation (lib/explain).
 */
import 'server-only';
import { getMedicineDb } from '@/lib/medicine/db';
import { bestMatch, duplicateGenerics } from '@/lib/medicine/lookup';
import { findAlternatives, nameIndex, type Product } from '@/lib/medicine/repo';
import { closestBanglaName, closestName, hasBangla } from '@/lib/medicine/suggest';
import { expiryFromText } from '@/lib/rules/medicine';
import type { AssistantCard, MedicineSummary } from './types';

export const summary = (p: Product): MedicineSummary => ({
  id: p.id,
  brand: p.brand,
  generic: p.generic,
  strength: p.strength,
  form: p.form,
  manufacturer: p.manufacturer,
  indication: p.indication ? (p.indication.length > 300 ? `${p.indication.slice(0, 300)}…` : p.indication) : null,
  ...(p.genericOnly ? { genericOnly: true } : {}),
});

/** Finds a medicine by name (brand or generic; typos and Bangla script tolerated). Best match only. */
export function searchMedicine(query: string): { medicine: MedicineSummary; all: MedicineSummary[] } | null {
  const db = getMedicineDb();
  if (!db) return null;
  const hit = bestMatch(db, query);
  return hit ? { medicine: summary(hit.product), all: hit.all.slice(0, 6).map(summary) } : null;
}

/**
 * Medicine names written in Bangla script are matched by sound (নাপা → Napa). Many ordinary Bangla words also sound
 * like a short brand (দুর্বল ≈ Durol, পড়া ≈ Para), so a Bangla word counts only when the message is just a name or
 * two, or mentions a medicine cue (ওষুধ, দাম, কী কাজে, বিকল্প …), and never when it is a common word.
 */
const BN_CUE = /ওষুধ|ঔষধ|ট্যাবলেট|ক্যাপসুল|সিরাপ|ইনজেকশন|ড্রপ|মলম|কাজে|কাজ\s*কী|কিসের|কীসের|দাম|বিকল্প|সস্তা|মেয়াদ|জেনেরিক|খাওয়া|খেলে|খাই|খাচ্ছি|খাচ্ছেন|খেতে|খাব|একসাথে|পার্শ্বপ্রতিক্রিয়া|প্রেসক্রিপশন/;
const BN_SUFFIX = /(?:গুলো|গুলি|টির|টার|টা|টি|এর|ের|কে|তে|য়|র)$/;
/** Common Bangla words that sound like a brand name; never taken for a medicine. */
const BN_COMMON = new Set(
  (
    'আমি আমার আমাকে আপনি আপনার তুমি তোমার তোমাকে সে তার তিনি তাঁর আমরা আমাদের ' +
    'কী কি কেন কখন কোথায় কোন কোনো কত কতটা কিভাবে কীভাবে কেমন ' +
    'এই ওই সেই এটা ওটা সেটা এটি ওটি সেটি এখন তখন আজ কাল আজই দিন রাত সকাল দুপুর বিকাল সন্ধ্যা ' +
    'করে করি করব করবো করছি করছে করতে করেন করুন করিয়ে করা হয় হবে হবেন হচ্ছে হলো হল হয়েছে আছে নেই না হ্যাঁ ' +
    'দুর্বল দুর্বলতা চলতে চলা পড়া পড়ে পড়েছে আলো আলোর মিল অমিল নাম জন্য যেমন চেষ্টা চিন্তা মাছ তথ্য একক লক্ষ্য ' +
    'ফ্রি কঠিন ছবি ছবিটি ছবিতে ছবির পাশে ফয়েল আসে ডেটা পেয়ে বের তবে কারণ ভালো খারাপ ব্যথা জ্বর মাথা পেট ' +
    'সুগার প্রেশার ডাক্তার হাসপাতাল খাবার ভাত পানি শরীর বাবা মা আম্মা আব্বা ছেলে মেয়ে ভাই বোন'
  ).split(/\s+/),
);

function banglaName(word: string, index: ReturnType<typeof nameIndex>) {
  const stems = [word, word.replace(BN_SUFFIX, '')].filter((w, i, a) => w.length >= 2 && a.indexOf(w) === i);
  if (stems.some((w) => BN_COMMON.has(w))) return null;
  for (const w of stems) {
    const m = closestBanglaName(w, index);
    if (m) return m;
  }
  return null;
}

/** Words in a free-text message that are medicine names in our database (exact or one OCR / typing slip). */
export function medicineNamesIn(text: string, max = 3): string[] {
  const db = getMedicineDb();
  if (!db) return [];
  const index = nameIndex(db);
  const out: string[] = [];
  const all = text.replace(/[^\p{L}\p{M}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
  const banglaOk = BN_CUE.test(text) || all.filter(hasBangla).length <= 2;
  const words = all.filter((w) => w.length >= 3 || hasBangla(w));
  const STOP = /^(?:what|when|which|where|does|this|that|with|from|have|cheaper|cheap|alternative|alternatives|medicine|tablet|capsule|expire|expiry|used|for|the|and|is|are|can|price|same|generic|brand|about|tell|explain|report|my)$/i;
  for (let i = 0; i < words.length && out.length < max; i++) {
    if (hasBangla(words[i]!)) {
      const m = banglaOk ? banglaName(words[i]!, index) : null;
      if (m && !out.includes(m.name)) out.push(m.name);
      continue;
    }
    for (const span of [2, 1]) {
      const phrase = words.slice(i, i + span).join(' ');
      if (span === 1 && STOP.test(phrase)) continue;
      const m = closestName(phrase, index);
      if (m && m.score <= 2 && !out.includes(m.name)) {
        out.push(m.name);
        i += span - 1;
        break;
      }
    }
  }
  return out;
}

export function alternativesCard(medicine: MedicineSummary): AssistantCard | null {
  const db = getMedicineDb();
  if (!db || medicine.genericOnly || medicine.id <= 0) return null;
  const r = findAlternatives(db, medicine.id, 8);
  if (r.status === 'not_found') return null;
  if (r.status !== 'ok') return { type: 'alternatives', medicine, alternatives: [], status: 'not_comparable' };
  return {
    type: 'alternatives',
    medicine: summary(r.product),
    status: 'ok',
    alternatives: r.alternatives.slice(0, 5).map((a) => ({ ...summary(a), unitPrice: a.unitPrice, cheaper: a.cheaper })),
  };
}

/** Same generic twice (e.g. Napa + Ace = paracetamol twice) among confirmed medicines. */
export function duplicatesCard(names: readonly string[]): AssistantCard | null {
  const db = getMedicineDb();
  if (!db) return null;
  const r = duplicateGenerics(db, names);
  const checked = r.resolved.flatMap((x) => (x.brand ? [x.brand] : []));
  if (checked.length < 2) return null;
  return { type: 'duplicates', groups: r.groups, checked };
}

/** Expiry from a date the user typed ("EXP 08/2027", "AUG 27"); unreadable → unknown, never a guess. */
export function expiryCard(dateText: string, today = new Date()): AssistantCard {
  const r = expiryFromText(dateText, today);
  return { type: 'expiry', status: r.status, exp: r.exp };
}
