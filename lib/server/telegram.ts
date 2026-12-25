import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { handleTelegram, type TelegramEnv } from '@/lib/telegram/core';
import { directTelegramEnv, getFamilyStore, n8nTelegramEnv } from './family';

const headers = { 'Cache-Control': 'no-store' };

let botName: { token: string; name: string } | null = null;

/** The bot's username from Telegram (getMe), asked once per server instance. */
async function usernameFromTelegram(apiBase: string, token: string): Promise<string | null> {
  if (botName?.token === token) return botName.name;
  try {
    const res = await fetch(`${apiBase}/bot${token}/getMe`, { signal: AbortSignal.timeout(5000) });
    const body = (await res.json()) as { ok?: boolean; result?: { username?: string } };
    const name = body.ok ? body.result?.username : undefined;
    if (!name || !/^[A-Za-z0-9_]{5,32}$/.test(name)) return null;
    botName = { token, name };
    return name;
  } catch {
    return null;
  }
}

/** Direct mode when TELEGRAM_BOT_TOKEN (+ TELEGRAM_WEBHOOK_SECRET) is set; otherwise n8n; otherwise null. */
async function telegramEnv(): Promise<TelegramEnv | null> {
  const direct = directTelegramEnv();
  if (direct) {
    const bot = direct.bot ?? (await usernameFromTelegram(direct.apiBase, direct.token));
    return bot ? { mode: 'direct', token: direct.token, webhookSecret: direct.webhookSecret, bot, apiBase: direct.apiBase } : null;
  }
  const n8n = n8nTelegramEnv();
  return n8n ? { mode: 'n8n', ...n8n } : null;
}

/**
 * Telegram alert routes. With neither the direct mode (TELEGRAM_BOT_TOKEN + TELEGRAM_WEBHOOK_SECRET) nor n8n
 * (N8N_WEBHOOK_URL + N8N_WEBHOOK_SECRET + TELEGRAM_BOT_USERNAME), or without Redis, they answer 503 "not_connected"
 * (status: { connected: false }) — the phone then says "Telegram alert not connected". Never a crash.
 */
export async function telegramRoute(req: NextRequest, action: string) {
  const store = getFamilyStore();
  const env = store ? await telegramEnv() : null;
  if (!env || !store) {
    if (action === 'status' && req.method === 'GET') return NextResponse.json({ connected: false, bot: null }, { headers });
    return NextResponse.json({ error: 'not_connected' }, { status: 503, headers });
  }
  try {
    const res = await handleTelegram(
      { store, env, fetch },
      { method: req.method === 'GET' ? 'GET' : 'POST', action, headers: req.headers, body: req.method === 'GET' ? '' : await req.text() },
    );
    return NextResponse.json(res.body, { status: res.status, headers });
  } catch {
    // Redis or the network failed: a clear answer, never a crash (and never the token in a message).
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers });
  }
}
