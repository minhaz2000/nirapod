// Nirapod → Telegram alert: verify the signature, refuse old requests, build one message per chat.
// Paste the same secret you set as N8N_WEBHOOK_SECRET on Vercel. Never commit the real secret.
const SECRET = 'REPLACE_WITH_N8N_WEBHOOK_SECRET';
const MAX_AGE_SECONDS = 300;
const crypto = require('crypto');

const item = $input.first();
const headers = item.json.headers || {};
const ts = String(headers['x-nirapod-timestamp'] || '');
const sig = String(headers['x-nirapod-signature'] || '').toLowerCase();
let raw = '';
try {
  raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
} catch (e) {
  raw = item.json.body ? JSON.stringify(item.json.body) : '';
}
const fail = (reason) => [{ json: { valid: false, reason } }];

if (SECRET.startsWith('REPLACE_')) return fail('secret_not_set');
if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig) || !raw) return fail('missing');
if (Math.abs(Date.now() / 1000 - Number(ts)) > MAX_AGE_SECONDS) return fail('stale');
const expected = crypto.createHmac('sha256', SECRET).update(ts + '.' + raw).digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return fail('bad_signature');

let a;
try {
  a = JSON.parse(raw);
} catch (e) {
  return fail('bad_json');
}
if (!['low_sugar', 'emergency_999'].includes(a.event)) return fail('bad_event');
if (!Array.isArray(a.chatIds) || a.chatIds.length < 1 || a.chatIds.length > 3) return fail('bad_chats');
const lang = a.locale === 'en' ? 'en' : 'bn';
const name = String(a.displayName || 'Nirapod').slice(0, 40);
const when = new Date(a.time);
const time = isNaN(when.getTime())
  ? ''
  : when.toLocaleString(lang === 'en' ? 'en-GB' : 'bn-BD', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });

const TEXT = {
  bn: {
    low_sugar: `⚠️ Nirapod: ${name} ${time}-এ রক্তে শর্করার একটি কম রিডিং সংরক্ষণ করেছেন। ফোন করে খোঁজ নিন।`,
    emergency_999: `⚠️ Nirapod: ${name} ${time}-এ ৯৯৯-এ কল বোতাম চেপেছেন। এখনই খোঁজ নিন।`,
    note: 'এই বার্তা কী সমস্যা হয়েছে তা বলে না। জরুরি হলে ৯৯৯-এ কল করুন।',
    map: 'অবস্থান',
  },
  en: {
    low_sugar: `⚠️ Nirapod: ${name} saved a low blood sugar reading at ${time}. Please call and check on them.`,
    emergency_999: `⚠️ Nirapod: ${name} tapped Call 999 at ${time}. Please check on them now.`,
    note: 'This message does not say what is wrong. In an emergency, call 999.',
    map: 'Location',
  },
}[lang];

let text = TEXT[a.event] + '\n' + TEXT.note;
if (typeof a.locationUrl === 'string' && /^https:\/\/www\.google\.com\/maps\?q=-?[\d.]+,-?[\d.]+$/.test(a.locationUrl)) {
  text += `\n📍 ${TEXT.map}: ${a.locationUrl}`;
}
return a.chatIds.filter((c) => /^-?\d{1,20}$/.test(String(c))).map((chatId) => ({ json: { valid: true, chatId: String(chatId), text } }));
