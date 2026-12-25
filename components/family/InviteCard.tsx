'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import Icon from '@/components/Icon';
import { FAMILY_MAX_DEVICES } from '@/config/family';
import { formatPairDigits, joinLink, type Invite } from '@/lib/family/crypto';
import type { PairSession } from '@/lib/family/client';

interface Props {
  invite: Invite;
  full: boolean;
  /** 6-digit code: opens a code on the relay, and checks whether the child's phone answered. */
  onCode?: { start: () => Promise<PairSession>; advance: (p: PairSession) => Promise<PairSession> };
  /** Demo mode: show the link without copy/share. */
  compact?: boolean;
}

/** Parent's phone: QR code + join link (key in the URL fragment only) + optional 6-digit code (ECDH, see crypto.ts). */
export default function InviteCard({ invite, full, onCode, compact }: Props) {
  const t = useTranslations('family.hub.invite');
  const locale = useLocale();
  const [link, setLink] = useState('');
  const [svg, setSvg] = useState('');
  const [copied, setCopied] = useState(false);
  /** Copy / share not possible on this browser: the link is shown to copy by hand (never a silent no-op). */
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState<PairSession | null>(null);
  const [codeError, setCodeError] = useState(false);
  const [now, setNow] = useState(0);

  // While a code is open: check every 2 s whether the child's phone answered (then the invite is sealed for it).
  useEffect(() => {
    if (!code || !onCode) return;
    const id = setInterval(async () => {
      setNow(Date.now());
      if (code.vnum || Date.now() > code.expiresAt) return;
      try {
        const next = await onCode.advance(code);
        if (next !== code) setCode(next);
      } catch {
        /* offline for a moment: tried again */
      }
    }, 2000);
    return () => clearInterval(id);
  }, [code, onCode]);
  const expired = !!code && !code.vnum && now > code.expiresAt;

  useEffect(() => {
    const l = joinLink(window.location.origin, locale, invite);
    QRCode.toString(l, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(
      (svg) => {
        setLink(l);
        setSvg(svg);
      },
      () => setLink(l),
    );
  }, [invite, locale]);

  if (full) {
    return (
      <p className="rounded-2xl bg-white p-4 shadow-sm" data-testid="invite-full">
        {t('full', { max: FAMILY_MAX_DEVICES })}
      </p>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="family-invite" data-link={link}>
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="plus" size={20} /> {t('title')}
      </h3>
      <p>{t('body', { max: FAMILY_MAX_DEVICES })}</p>
      {svg && (
        <div
          role="img"
          aria-label={t('qrAlt')}
          data-testid="invite-qr"
          className="mx-auto w-full max-w-56 [&_svg]:h-auto [&_svg]:w-full"
          // QR SVG generated on this phone from the link (no user text inside).
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
      {!compact && (
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
          <button
            type="button"
            data-testid="invite-copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                setManual(false);
              } catch {
                setCopied(false);
                setManual(true);
              }
            }}
            className="min-h-12 rounded-xl border-2 border-teal-800 px-3 font-bold text-teal-900"
          >
            {copied ? t('copied') : t('copy')}
          </button>
          <button
            type="button"
            data-testid="invite-share"
            onClick={async () => {
              if (navigator.share) {
                try {
                  return await navigator.share({ url: link, title: t('title') });
                } catch (e) {
                  if ((e as Error).name === 'AbortError') return; // the user closed the share sheet
                }
              }
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                setManual(false);
              } catch {
                setManual(true);
              }
            }}
            className="min-h-12 rounded-xl border-2 border-teal-800 px-3 font-bold text-teal-900"
          >
            {t('share')}
          </button>
        </div>
      )}
      {copied && (
        <p role="status" className="text-green-800" data-testid="invite-copied">
          {t('copiedHint')}
        </p>
      )}
      {manual && (
        <div role="status" className="space-y-1 rounded-xl border-2 border-amber-600 bg-amber-50 p-3 text-amber-950" data-testid="invite-manual">
          <p>{t('manual')}</p>
          <p className="select-all break-all font-mono text-sm" data-testid="invite-link-text">
            {link}
          </p>
        </div>
      )}
      {onCode && (
        <div className="space-y-2">
          {code && !expired ? (
            <div className="space-y-2 rounded-xl bg-teal-50 p-3" data-testid="invite-code" data-code={code.code}>
              <p className="text-center text-4xl font-bold tracking-widest text-teal-950" data-testid="invite-code-digits">
                {formatPairDigits(code.code, locale)}
              </p>
              <p className="text-sm">{t('codeBody')}</p>
              {code.vnum ? (
                <p className="rounded-lg bg-white p-2 text-center font-semibold" data-testid="invite-code-verify" data-vnum={code.vnum}>
                  {t('codeVerify', { n: formatVnum(code.vnum, locale) })}
                </p>
              ) : (
                <p className="text-sm text-slate-700" data-testid="invite-code-waiting">
                  {t('codeWaiting')}
                </p>
              )}
            </div>
          ) : (
            <button
              type="button"
              data-testid="invite-code-show"
              onClick={async () => {
                try {
                  setCode(await onCode.start());
                  setNow(Date.now());
                  setCodeError(false);
                } catch {
                  setCodeError(true);
                }
              }}
              className="min-h-11 w-full rounded-xl px-3 font-semibold text-teal-900 underline underline-offset-4"
            >
              {expired ? t('codeExpired') : t('code')}
            </button>
          )}
          {codeError && <p className="text-sm text-red-800">{t('codeFailed')}</p>}
        </div>
      )}
    </section>
  );
}

/** 4-digit verification number, in Bangla digits on a Bangla screen. */
export function formatVnum(n: string, locale: string) {
  return locale === 'bn' ? Array.from(n, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)] ?? d).join('') : n;
}
