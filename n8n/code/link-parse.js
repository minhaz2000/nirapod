// Telegram → Nirapod: read /start <code> or /stop, and sign the request to Nirapod's link route.
// Paste the same secret you set as N8N_WEBHOOK_SECRET on Vercel. Never commit the real secret.
const SECRET = 'REPLACE_WITH_N8N_WEBHOOK_SECRET';
const crypto = require('crypto');

const msg = $input.first().json.message || {};
const chatId = String((msg.chat && msg.chat.id) || '');
const text = String(msg.text || '').trim();
const firstName = String((msg.from && msg.from.first_name) || '').slice(0, 40);
if (!/^-?\d{1,20}$/.test(chatId)) return [];

const start = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{22})$/.exec(text);
if (start && !SECRET.startsWith('REPLACE_')) {
  const body = JSON.stringify({ code: start[1], chatId, firstName });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', SECRET).update(ts + '.' + body).digest('hex');
  return [{ json: { mode: 'link', chatId, body, ts, sig } }];
}
if (/^\/stop(?:@\w+)?$/.test(text)) return [{ json: { mode: 'stop', chatId } }];
return [{ json: { mode: 'help', chatId } }];
