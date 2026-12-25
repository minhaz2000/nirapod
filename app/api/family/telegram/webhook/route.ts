import type { NextRequest } from 'next/server';
import { telegramRoute } from '@/lib/server/telegram';

/**
 * POST /api/family/telegram/webhook — Telegram's bot webhook (direct mode, TELEGRAM_BOT_TOKEN set).
 * Every call must carry X-Telegram-Bot-Api-Secret-Token = TELEGRAM_WEBHOOK_SECRET (set with setWebhook's
 * secret_token). Handles /start <code> (one-time, 10 minutes) and /stop; replies with sendMessage. Nothing stored
 * except, until the phone collects it, the chat id under the link code.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = (req: NextRequest) => telegramRoute(req, 'webhook');
