/**
 * Telegram message texts (the direct mode sends them itself; the n8n workflows in n8n/ carry the same words).
 * An alert says only who, what kind of event, when, and the map link if the user allowed it — never a glucose
 * value, a medicine or a diagnosis.
 */
import type { AlertRequest } from './alert';

const MAPS = /^https:\/\/www\.google\.com\/maps\?q=-?[\d.]+,-?[\d.]+$/;

function when(iso: string, lang: 'bn' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(lang === 'en' ? 'en-GB' : 'bn-BD', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
}

/** The alert text for one payload (already cleaned by n8nPayload: allowed fields only, name redacted). */
export function alertText(a: AlertRequest): string {
  const lang = a.locale === 'en' ? 'en' : 'bn';
  const name = a.displayName.slice(0, 40);
  const time = when(a.time, lang);
  const T = {
    bn: {
      low_sugar: `⚠️ Nirapod: ${name} ${time}-এ রক্তে শর্করার একটি কম রিডিং সংরক্ষণ করেছেন। ফোন করে খোঁজ নিন।`,
      emergency_999: `⚠️ Nirapod: ${name} ${time}-এ ৯৯৯-এ কল বোতাম চেপেছেন। এখনই খোঁজ নিন।`,
      danger_sign: `⚠️ Nirapod: ${name}-এর ফোনে ${time}-এ বিপদের লক্ষণের জরুরি পরামর্শ দেখানো হয়েছে। এখনই খোঁজ নিন।`,
      missed_checkin: `Nirapod: ${name} আজ নির্ধারিত সময়ের মধ্যে "আমি ভালো আছি" জানাননি (${time} পর্যন্ত)। ফোন করে খোঁজ নিন।`,
      note: 'এই বার্তা কী সমস্যা হয়েছে তা বলে না। জরুরি হলে ৯৯৯-এ কল করুন।',
      map: 'অবস্থান',
    },
    en: {
      low_sugar: `⚠️ Nirapod: ${name} saved a low blood sugar reading at ${time}. Please call and check on them.`,
      emergency_999: `⚠️ Nirapod: ${name} tapped Call 999 at ${time}. Please check on them now.`,
      danger_sign: `⚠️ Nirapod: emergency guidance for danger signs was shown on ${name}'s phone at ${time}. Please check on them now.`,
      missed_checkin: `Nirapod: ${name} has not checked in today (as of ${time}). Please call and check on them.`,
      note: 'This message does not say what is wrong. In an emergency, call 999.',
      map: 'Location',
    },
  }[lang];
  let text = `${T[a.event]}\n${T.note}`;
  if (a.locationUrl && MAPS.test(a.locationUrl)) text += `\n📍 ${T.map}: ${a.locationUrl}`;
  return text;
}

export function linkedText(name: string, locale: 'bn' | 'en'): string {
  const bn = `আপনি এখন ${name}-এর Nirapod সতর্কবার্তা পাবেন।`;
  const en = `You will now get ${name}'s Nirapod alerts.`;
  return locale === 'en' ? `${en}\n${bn}` : `${bn}\n${en}`;
}

/** "Send test message" on the Telegram card. */
export function testText(name: string, locale: 'bn' | 'en'): string {
  const bn = `✅ Nirapod পরীক্ষামূলক বার্তা: ${name}-এর সতর্কবার্তা এখানে আসবে। এটি শুধু একটি পরীক্ষা; কোনো সমস্যা হয়নি।`;
  const en = `✅ Nirapod test message: ${name}'s alerts will arrive here. This is only a test; nothing is wrong.`;
  return locale === 'en' ? `${en}\n${bn}` : `${bn}\n${en}`;
}

export const EXPIRED_TEXT =
  'এই লিংকটি আর কাজ করছে না (একবারই, ১০ মিনিট চলে)। নতুন লিংক চেয়ে নিন।\n' + 'This link no longer works (it works once, for 10 minutes). Ask for a new one.';

export const STOP_TEXT =
  'ঠিক আছে। Nirapod সতর্কবার্তা পুরোপুরি বন্ধ করতে এই বটটি Block করুন (Telegram আর কোনো বার্তা পৌঁছাবে না), আর যিনি আপনাকে যুক্ত করেছেন তাঁকে Nirapod থেকে আপনাকে সরাতে বলুন।\n' +
  'OK. To stop Nirapod alerts completely, block this bot (Telegram will not deliver any more messages), and ask the person who added you to remove you in Nirapod.';

export const HELP_TEXT =
  'এই বট শুধু Nirapod-এর সতর্কবার্তা পাঠায়। যুক্ত হতে পরিবারের সদস্যের ফোনে দেখানো লিংকটি খুলুন।\n' +
  "This bot only sends Nirapod alerts. To join, open the link shown on your family member's phone.";
