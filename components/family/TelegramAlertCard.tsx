'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import Icon from '@/components/Icon';
import Notice from '@/components/Notice';
import { TELEGRAM_MAX_CONTACTS } from '@/config/family';
import { loadFamily } from '@/lib/family/local';
import type { TelegramSettings } from '@/lib/store/db';
import {
  TELEGRAM_CHANGED,
  addContact,
  checkLinkCode,
  createLinkCode,
  lastTelegramAlert,
  loadTelegram,
  removeContact,
  saveTelegram,
  sendTelegramTest,
  telegramStatus,
  type LinkCode,
  type TelegramLast,
  type TelegramTestResult,
  type TelegramStatus,
} from '@/lib/telegram/local';

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';
const CHECK_MS = 3000;

/**
 * Opt-in Telegram alert (free — part of emergency alerts). Off by default; says clearly that it is not end-to-end
 * encrypted by Nirapod and lists exactly what the message contains. Up to 3 family members link by pressing Start.
 * SMS is shown as "Coming soon" only.
 */
export default function TelegramAlertCard() {
  const t = useTranslations('family.telegram');
  const locale = useLocale() === 'en' ? 'en' : 'bn';
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [s, setS] = useState<TelegramSettings | null>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<'saved' | 'needName' | 'failed' | 'expired' | { linked: string } | null>(null);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [svg, setSvg] = useState('');
  const [copied, setCopied] = useState(false);
  const [member, setMember] = useState(false);
  const [test, setTest] = useState<TelegramTestResult | 'busy' | null>(null);
  const [last, setLast] = useState<TelegramLast | null>(null);

  useEffect(() => {
    let alive = true;
    loadFamily().then((f) => alive && setMember(f?.role === 'member' && !f.removed));
    const load = () =>
      loadTelegram().then((x) => {
        if (!alive) return;
        setS(x);
        setLast(lastTelegramAlert());
        setName((n) => n || x.displayName);
      });
    Promise.all([telegramStatus(), load()]).then(([st]) => alive && setStatus(st));
    window.addEventListener(TELEGRAM_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(TELEGRAM_CHANGED, load);
    };
  }, []);

  // While a link code is open, ask the server every few seconds whether someone pressed Start.
  useEffect(() => {
    if (!code || !s) return;
    let alive = true;
    QRCode.toString(code.link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then((x) => alive && setSvg(x), () => undefined);
    const id = setInterval(async () => {
      try {
        const r = await checkLinkCode(s, code.code);
        if (!alive || r.status === 'pending') return;
        clearInterval(id);
        setCode(null);
        if (r.status === 'expired') return setMsg('expired');
        const next = addContact(await loadTelegram(), r.chatId, r.firstName);
        await saveTelegram(next);
        setMsg({ linked: r.firstName || 'Telegram' });
      } catch {
        /* offline: try again */
      }
    }, CHECK_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [code, s]);

  /** Shows the change at once, then saves it. */
  async function update(patch: Partial<TelegramSettings>) {
    setS((prev) => (prev ? { ...prev, ...patch } : prev));
    await saveTelegram({ ...(await loadTelegram()), ...patch });
  }

  const full = (s?.contacts.length ?? 0) >= TELEGRAM_MAX_CONTACTS;
  // A child's phone receives alerts; the Telegram alert is set up on the parent's (or a single user's) phone.
  if (member) return null;

  return (
    <section className={card} data-testid="telegram-card" data-connected={status ? String(status.connected) : undefined}>
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="phone" size={22} /> {t('title')}
      </h2>
      {status && !status.connected && (
        <div data-testid="telegram-not-connected">
          <Notice tone="warning">
            <p className="font-bold">{t('notConnected')}</p>
            <p>{t('notConnectedHint')}</p>
          </Notice>
        </div>
      )}

      {status?.connected && s && (
        <>
          <label className="flex min-h-11 cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={(e) => update({ enabled: e.target.checked })}
              data-testid="telegram-switch"
              className="mt-1 size-6 shrink-0 accent-teal-800"
            />
            <span>
              <span className="block font-semibold">{t('switch')}</span>
              <span className="block text-sm text-slate-700">{t('switchHint', { max: TELEGRAM_MAX_CONTACTS })}</span>
            </span>
          </label>
          <div className="rounded-xl border-2 border-amber-600 bg-amber-50 p-3 text-amber-950" data-testid="telegram-warning">
            <p className="font-bold">{status.mode === 'direct' ? t('warningDirect') : t('warning')}</p>
            <p className="mt-1 text-sm">
              <span className="font-semibold">{t('fieldsTitle')}</span> {t('fields')}
            </p>
          </div>

          {s.enabled && (
            <div className="space-y-3">
              <label className="block">
                <span className="font-semibold">{t('name')}</span>
                <input
                  value={name}
                  maxLength={40}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('namePlaceholder')}
                  data-testid="telegram-name"
                  className="mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg"
                />
                <span className="text-sm text-slate-700">{t('nameHint')}</span>
              </label>
              <button
                type="button"
                data-testid="telegram-name-save"
                className="min-h-11 rounded-xl border-2 border-teal-800 px-4 font-semibold text-teal-900"
                onClick={async () => {
                  if (!name.trim()) return setMsg('needName');
                  await update({ displayName: name.trim().slice(0, 40) });
                  setMsg('saved');
                }}
              >
                {t('save')}
              </button>
              <label className="flex min-h-11 cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={s.shareLocation}
                  onChange={(e) => update({ shareLocation: e.target.checked })}
                  data-testid="telegram-location"
                  className="mt-1 size-6 shrink-0 accent-teal-800"
                />
                <span>
                  <span className="block font-semibold">{t('location')}</span>
                  <span className="block text-sm text-slate-700">{t('locationHint')}</span>
                </span>
              </label>

              <div className="space-y-2" data-testid="telegram-contacts">
                <h3 className="font-bold">{t('contacts', { n: s.contacts.length, max: TELEGRAM_MAX_CONTACTS })}</h3>
                {s.contacts.length === 0 && <p className="text-slate-700">{t('none')}</p>}
                <ul className="divide-y divide-slate-200">
                  {s.contacts.map((c) => (
                    <li key={c.chatId} className="flex items-center justify-between gap-2 py-2" data-testid="telegram-contact" data-chat={c.chatId}>
                      <span className="min-w-0 font-semibold break-words">{c.firstName || 'Telegram'}</span>
                      <button
                        type="button"
                        data-testid="telegram-remove"
                        onClick={() => saveTelegram(removeContact(s, c.chatId))}
                        className="min-h-11 shrink-0 rounded-xl border-2 border-red-700 px-3 font-semibold text-red-800"
                      >
                        {t('remove')}
                      </button>
                    </li>
                  ))}
                </ul>
                {s.contacts.length > 0 && <p className="text-sm text-slate-700">{t('removeHint')}</p>}
              </div>

              {s.contacts.length > 0 && (
                <div className="space-y-2">
                  <button
                    type="button"
                    data-testid="telegram-test"
                    disabled={test === 'busy'}
                    className="min-h-12 w-full rounded-xl border-2 border-teal-800 px-4 font-bold text-teal-900 disabled:opacity-60"
                    onClick={async () => {
                      setTest('busy');
                      setTest(await sendTelegramTest(await loadTelegram(), locale));
                    }}
                  >
                    {test === 'busy' ? t('test.sending') : t('test.button')}
                  </button>
                  {test && test !== 'busy' && <TestReport r={test} names={Object.fromEntries(s.contacts.map((c) => [c.chatId, c.firstName || 'Telegram']))} />}
                  {last && (
                    <p className="text-sm" data-testid="telegram-last" data-result={last.result}>
                      {t(`last.${last.result}`, { time: new Date(last.at).toLocaleString(locale === 'en' ? 'en-GB' : 'bn-BD', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }) })}
                      {last.reasons?.length ? ` — ${last.reasons.join('; ')}` : ''}
                    </p>
                  )}
                </div>
              )}

              {full ? (
                <p className="text-slate-700">{t('full', { max: TELEGRAM_MAX_CONTACTS })}</p>
              ) : (
                !code && (
                  <button
                    type="button"
                    data-testid="telegram-add"
                    className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white"
                    onClick={async () => {
                      const current = await loadTelegram();
                      if (!current.displayName.trim()) return setMsg('needName');
                      try {
                        setMsg(null);
                        setSvg('');
                        setCode(await createLinkCode(current, locale));
                      } catch {
                        setMsg('failed');
                      }
                    }}
                  >
                    {t('add')}
                  </button>
                )
              )}

              {code && (
                <div className="space-y-2 rounded-xl border-2 border-teal-700 p-3" data-testid="telegram-link" data-link={code.link}>
                  <p className="font-bold">{t('linkTitle')}</p>
                  {svg && (
                    <div
                      role="img"
                      aria-label={t('qrAlt')}
                      data-testid="telegram-qr"
                      className="mx-auto w-48 max-w-full [&_svg]:h-auto [&_svg]:w-full"
                      dangerouslySetInnerHTML={{ __html: svg }}
                    />
                  )}
                  <p className="text-sm break-all">{code.link}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      className="min-h-11 rounded-xl border-2 border-teal-800 px-2 font-semibold text-teal-900"
                      onClick={() => navigator.clipboard?.writeText(code.link).then(() => setCopied(true), () => undefined)}
                    >
                      {copied ? t('copied') : t('copy')}
                    </button>
                    <a href={code.link} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center rounded-xl border-2 border-teal-800 px-2 font-semibold text-teal-900">
                      {t('open')}
                    </a>
                  </div>
                  <p className="text-sm text-slate-700">{t('linkHint')}</p>
                  <p role="status" className="font-semibold" data-testid="telegram-waiting">
                    {t('waiting')}
                  </p>
                </div>
              )}
            </div>
          )}

          {msg && (
            <p role="status" data-testid="telegram-msg" className={typeof msg === 'object' || msg === 'saved' ? 'text-green-800' : 'text-red-800'}>
              {typeof msg === 'object' ? t('linked', { name: msg.linked }) : t(msg)}
            </p>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-slate-300 bg-slate-50 p-3" data-testid="sms-option">
        <label className="flex min-w-0 items-start gap-3 text-slate-600">
          <input type="checkbox" disabled data-testid="sms-switch" className="mt-1 size-6 shrink-0" />
          <span>
            <span className="block font-semibold">{t('sms')}</span>
            <span className="block text-sm">{t('smsHint')}</span>
          </span>
        </label>
        <span className="shrink-0 rounded-full border border-slate-500 bg-white px-2 py-1 text-xs font-bold text-slate-800" data-testid="sms-soon">
          {t('smsSoon')}
        </span>
      </div>
      <p className="text-sm font-semibold text-red-900">{t('free')}</p>
    </section>
  );
}

/** What Telegram actually answered, per linked chat, and whether /start can reach this server (the webhook). */
function TestReport({ r, names }: { r: TelegramTestResult; names: Record<string, string> }) {
  const t = useTranslations('family.telegram.test');
  if (r.status !== 200) {
    const key = r.status === 0 ? 'offline' : r.status === 429 ? 'rateLimited' : r.status === 503 ? 'notConnected' : 'failed';
    return (
      <p role="status" className="font-semibold text-red-800" data-testid="telegram-test-result" data-ok="false" data-kind={key}>
        {t(key)}
      </p>
    );
  }
  if (r.mode === 'n8n') {
    return (
      <p role="status" className="text-slate-800" data-testid="telegram-test-result" data-kind="n8n">
        {t('n8n')}
      </p>
    );
  }
  const ok = (r.results ?? []).every((x) => x.ok);
  return (
    <div role="status" className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm" data-testid="telegram-test-result" data-ok={String(ok)}>
      <ul>
        {(r.results ?? []).map((x) => (
          <li key={x.chatId} data-testid="telegram-test-chat" data-ok={String(x.ok)} className={x.ok ? 'text-green-800' : 'font-semibold text-red-800'}>
            {x.ok ? t('chatOk', { name: names[x.chatId] ?? 'Telegram' }) : t('chatFailed', { name: names[x.chatId] ?? 'Telegram', reason: x.reason ?? '' })}
          </li>
        ))}
      </ul>
      {r.webhook && (
        <p data-testid="telegram-test-webhook" data-set={String(r.webhook.set)} data-ours={String(r.webhook.ours)} className={r.webhook.set && r.webhook.ours ? 'text-slate-700' : 'font-semibold text-red-800'}>
          {!r.webhook.set ? t('webhookMissing') : !r.webhook.ours ? t('webhookOther', { host: r.webhook.host ?? '?' }) : t('webhookOk')}
          {r.webhook.lastError ? ` ${t('webhookError', { error: r.webhook.lastError })}` : ''}
        </p>
      )}
    </div>
  );
}
