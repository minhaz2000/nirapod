'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import Icon from '@/components/Icon';
import { FAMILY_MAX_DEVICES } from '@/config/family';
import { joinLink, type Invite } from '@/lib/family/crypto';

interface Props {
  invite: Invite;
  full: boolean;
  /** Creates a 6-word code on the relay (null in demo mode, which uses the link only). */
  onWords?: () => Promise<string[]>;
  /** Demo mode: show the link without copy/share. */
  compact?: boolean;
}

/** Parent's phone: QR code + join link (key in the URL fragment only) + optional 6-word fallback code. */
export default function InviteCard({ invite, full, onWords, compact }: Props) {
  const t = useTranslations('family.hub.invite');
  const locale = useLocale();
  const [link, setLink] = useState('');
  const [svg, setSvg] = useState('');
  const [copied, setCopied] = useState(false);
  /** Copy / share not possible on this browser: the link is shown to copy by hand (never a silent no-op). */
  const [manual, setManual] = useState(false);
  const [words, setWords] = useState<string[] | null>(null);
  const [wordsError, setWordsError] = useState(false);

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
      {onWords && (
        <div className="space-y-2">
          {words ? (
            <div className="space-y-1 rounded-xl bg-teal-50 p-3" data-testid="invite-words">
              <p className="text-2xl font-bold tracking-wide text-teal-950" lang="en">
                {words.join(' ')}
              </p>
              <p className="text-sm">{t('wordsBody')}</p>
            </div>
          ) : (
            <button
              type="button"
              data-testid="invite-words-show"
              onClick={async () => {
                try {
                  setWords(await onWords());
                  setWordsError(false);
                } catch {
                  setWordsError(true);
                }
              }}
              className="min-h-11 w-full rounded-xl px-3 font-semibold text-teal-900 underline underline-offset-4"
            >
              {t('words')}
            </button>
          )}
          {wordsError && <p className="text-sm text-red-800">{t('wordsFailed')}</p>}
        </div>
      )}
    </section>
  );
}
