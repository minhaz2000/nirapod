/**
 * A tiny stand-in for the Telegram Bot API (e2e only; nothing reaches Telegram).
 * POST /bot<token>/sendMessage records { token_ok, body } (chat 403403 answers like a chat that blocked the bot);
 * GET /bot<token>/getMe answers the test bot; getWebhookInfo answers a webhook set to WEBHOOK_URL.
 * GET /received → { items }; POST /reset clears them.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_TELEGRAM_PORT ?? 3197);
const TOKEN = process.env.MOCK_TELEGRAM_TOKEN ?? '';
const WEBHOOK_URL = process.env.MOCK_TELEGRAM_WEBHOOK_URL ?? 'http://localhost:3103/api/family/telegram/webhook';
let items = [];
const reply = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  if (req.url === '/health') return reply(res, 200, { ok: true });
  if (req.method === 'GET' && req.url === '/received') return reply(res, 200, { items });
  if (req.method === 'POST' && req.url === '/reset') {
    items = [];
    return reply(res, 200, { ok: true });
  }
  const m = /^\/bot([^/]+)\/(sendMessage|getMe|getWebhookInfo)$/.exec(req.url ?? '');
  if (!m) return reply(res, 404, { ok: false });
  if (m[1] !== TOKEN) return reply(res, 401, { ok: false, description: 'Unauthorized' });
  if (m[2] === 'getWebhookInfo') return reply(res, 200, { ok: true, result: { url: WEBHOOK_URL, pending_update_count: 0 } });
  if (m[2] === 'getMe') return reply(res, 200, { ok: true, result: { id: 1, is_bot: true, username: 'nirapod_direct_test_bot' } });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    if (String(body.chat_id) === '403403') return reply(res, 403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
    items.push({ body });
    reply(res, 200, { ok: true, result: { message_id: items.length } });
  });
}).listen(PORT, () => console.log(`mock telegram on ${PORT}`));
