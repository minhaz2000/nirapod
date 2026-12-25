'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Notice from '@/components/Notice';
import { Link, useRouter } from '@/i18n/navigation';
import { answerPairCode, joinFamily } from '@/lib/family/client';
import { parseJoinFragment, parsePairDigits, type Invite } from '@/lib/family/crypto';
import { formatVnum } from './InviteCard';
import { http } from '@/lib/family/local';
import { useFamily } from './useFamily';
import { saveFamilyLogin } from './RoleLogin';
import { getSettings } from '@/lib/store/settings';

const input = 'mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg';
type Failure = 'full' | 'notFound' | 'offline' | 'code' | 'codeNotFound' | 'codeLocked' | 'codeUsed' | 'codeTimeout' | 'name' | null;

/**
 * Child's phone joins a family from the invite link (key in the URL fragment) or the 6-digit code (the code only
 * finds the parent's phone; the key is agreed by ECDH and checked with a 4-digit number on both phones).
 * The name is sealed with the family key before it is sent; the parent's phone number stays on this phone.
 */
export default function JoinFamily({ initialName = '' }: { initialName?: string } = {}) {
  const t = useTranslations('family.join');
  const th = useTranslations('family.hub');
  const router = useRouter();
  const { ready, state, connected, save } = useFamily();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [checked, setChecked] = useState(false);
  const locale = useLocale();
  const [digits, setDigits] = useState('');
  const [left, setLeft] = useState(0);
  const [vnum, setVnum] = useState<string | null>(null);
  const [myName, setMyName] = useState(initialName);
  const [labelChoice, setLabelChoice] = useState<'amma' | 'abba' | 'other'>('amma');
  const [otherLabel, setOtherLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);

  useEffect(() => {
    const inv = parseJoinFragment(window.location.hash);
    // Remove the key from the address bar and history as soon as it is read.
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    const id = setTimeout(() => {
      setInvite(inv);
      setChecked(true);
    }, 0);
    return () => clearTimeout(id);
  }, []);

  if (!ready || !checked) return <p>{th('loading')}</p>;
  if (!connected) {
    return (
      <div data-testid="family-not-connected">
        <Notice tone="warning">
          <p className="font-bold">{th('notConnected')}</p>
          <p>{th('notConnectedHint')}</p>
        </Notice>
      </div>
    );
  }
  if (state && !state.removed) {
    return (
      <div className="space-y-3" data-testid="join-already">
        <Notice>{t('already')}</Notice>
        <Link href="/family" className="inline-flex min-h-11 items-center font-semibold text-teal-800 underline underline-offset-4">
          {t('back')}
        </Link>
      </div>
    );
  }

  const parentLabel = labelChoice === 'other' ? otherLabel.trim() : t(`labels.${labelChoice}`);

  async function submit() {
    if (!myName.trim() || !parentLabel) return setFailure('name');
    let inv = invite;
    let v: string | undefined;
    if (!inv) {
      const code = parsePairDigits(digits);
      if (!code) return setFailure('code');
      setBusy(true);
      setFailure(null);
      try {
        const a = await answerPairCode(http, code);
        v = a.vnum;
        setVnum(a.vnum);
        inv = await a.invite;
      } catch (e) {
        const err = e as { status?: number; body?: { error?: string; left?: number } };
        setBusy(false);
        setVnum(null);
        if (err.status === 0) return setFailure('offline');
        if (err.status === 429) return setFailure('codeLocked');
        if (err.status === 409) return setFailure('codeUsed');
        if (err.status === 408) return setFailure('codeTimeout');
        setLeft(typeof err.body?.left === 'number' ? err.body.left : 0);
        return setFailure('codeNotFound');
      }
    }
    setBusy(true);
    try {
      await save(await joinFamily(http, inv, { myName, parentLabel, parentPhone: phone, ...(v ? { vnum: v } : {}) }));
      // This phone is now a child's phone: the demo login follows (no password; on this phone only).
      if ((await getSettings()).familyLogin?.role !== 'child') await saveFamilyLogin(myName, 'child');
      router.push('/family');
    } catch (e) {
      const s = (e as { status?: number }).status;
      setFailure(s === 409 ? 'full' : s === 404 ? 'notFound' : 'offline');
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      data-testid="join-form"
      data-invite={invite ? 'link' : 'code'}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p>{t('intro')}</p>
      {invite ? (
        <Notice>{t('fromLink')}</Notice>
      ) : (
        <label className="block">
          <span className="font-semibold">{t('code')}</span>
          <span className="block text-sm text-slate-700">{t('noLink')}</span>
          <input
            value={digits}
            onChange={(e) => setDigits(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={9}
            placeholder="123 456"
            data-testid="join-code"
            className={`${input} text-center text-3xl tracking-widest`}
          />
        </label>
      )}
      <label className="block">
        <span className="font-semibold">{t('myName')}</span>
        <input value={myName} onChange={(e) => setMyName(e.target.value)} maxLength={40} data-testid="join-name" className={input} />
      </label>
      <fieldset>
        <legend className="font-semibold">{t('parentLabel')}</legend>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {(['amma', 'abba', 'other'] as const).map((k) => (
            <label key={k} className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border-2 border-slate-300 px-2 text-center has-[:checked]:border-teal-800 has-[:checked]:bg-teal-50">
              <input type="radio" name="parentLabel" className="sr-only" checked={labelChoice === k} onChange={() => setLabelChoice(k)} data-testid={`join-label-${k}`} />
              {t(`labels.${k}`)}
            </label>
          ))}
        </div>
        {labelChoice === 'other' && <input value={otherLabel} onChange={(e) => setOtherLabel(e.target.value)} maxLength={30} data-testid="join-label-text" className={input} aria-label={t('labels.other')} />}
      </fieldset>
      <label className="block">
        <span className="font-semibold">{t('parentPhone')}</span>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="off" data-testid="join-phone" className={input} />
      </label>
      <p className="text-sm text-slate-700">{t('privacy')}</p>
      {vnum && busy && (
        <div className="rounded-xl bg-teal-50 p-3" data-testid="join-verify" data-vnum={vnum}>
          <p className="text-lg font-bold">{t('verify', { n: formatVnum(vnum, locale) })}</p>
          <p className="text-sm">{t('waiting')}</p>
        </div>
      )}
      {failure && (
        <p role="alert" className="font-semibold text-red-800" data-testid="join-error" data-kind={failure}>
          {failure === 'codeNotFound' ? t('errors.codeNotFound', { left }) : t(`errors.${failure}`)}
        </p>
      )}
      <button type="submit" disabled={busy} data-testid="join-submit" className="min-h-14 w-full rounded-2xl bg-teal-800 px-4 text-lg font-bold text-white disabled:opacity-60">
        {busy ? t('joining') : t('join')}
      </button>
    </form>
  );
}
