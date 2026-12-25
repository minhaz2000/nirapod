import type { NextRequest } from 'next/server';
import { telegramRoute } from '@/lib/server/telegram';

/**
 * Telegram linking: GET status; POST code (phone makes a one-time code), check (phone collects the chat id once),
 * link (n8n, HMAC-signed: someone sent /start <code>). See lib/telegram/core.ts.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function route(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  return telegramRoute(req, action === 'alert' || action === 'webhook' ? 'unknown' : action);
}

export const GET = route;
export const POST = route;
