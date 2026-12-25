'use client';

import { useTranslations } from 'next-intl';
import { dropTelegramRequest, type FamilyState } from '@/lib/family/client';
import { addContact, loadTelegram, saveTelegram } from '@/lib/telegram/local';
import { getSettings } from '@/lib/store/settings';

/** Parent's phone: a family member asks for the alerts on their Telegram. Allow adds them; nothing before that. */
export default function TelegramRequests({ state, save }: { state: FamilyState; save: (s: FamilyState) => Promise<void> }) {
  const t = useTranslations('family.telegram.requests');
  const list = state.tgRequests ?? [];
  if (!list.length) return null;
  return (
    <section className="space-y-3 rounded-3xl border-4 border-amber-600 bg-amber-50 p-4" data-testid="tg-requests">
      <h2 className="text-lg font-bold">{t('title')}</h2>
      {list.map((r) => (
        <div key={r.chatId} className="space-y-2" data-testid="tg-request" data-chat={r.chatId}>
          <p className="text-lg">{t('ask', { name: r.fromName, tg: r.firstName || 'Telegram' })}</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="tg-request-allow"
              className="min-h-14 rounded-xl bg-teal-800 px-3 text-lg font-bold text-white"
              onClick={async () => {
                const tg = await loadTelegram();
                const name = tg.displayName.trim() || (await getSettings()).familyLogin?.name || 'Nirapod';
                await saveTelegram({ ...addContact(tg, r.chatId, r.firstName || r.fromName), enabled: true, displayName: name.slice(0, 40) });
                await save(dropTelegramRequest(state, r.chatId));
              }}
            >
              {t('allow')}
            </button>
            <button type="button" data-testid="tg-request-no" onClick={() => save(dropTelegramRequest(state, r.chatId))} className="min-h-14 rounded-xl border-2 border-slate-500 bg-white px-3 text-lg font-bold">
              {t('no')}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
