'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import { getSettings, SETTINGS_CHANGED, updateSettings } from '@/lib/store/settings';
import type { Settings } from '@/lib/store/db';

export type FamilyLogin = NonNullable<Settings['familyLogin']>;

/** The demo login saved on this phone (null when none); follows changes at once. */
export function useFamilyLogin(): { loaded: boolean; login: FamilyLogin | null; loggedOut: boolean } {
  const [v, setV] = useState<{ loaded: boolean; login: FamilyLogin | null; loggedOut: boolean }>({ loaded: false, login: null, loggedOut: false });
  useEffect(() => {
    let alive = true;
    const load = () =>
      getSettings().then(
        (s) => alive && setV({ loaded: true, login: s.familyLogin ?? null, loggedOut: s.familyLoggedOut === true }),
        () => alive && setV({ loaded: true, login: null, loggedOut: false }),
      );
    void load();
    window.addEventListener(SETTINGS_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(SETTINGS_CHANGED, load);
    };
  }, []);
  return v;
}

export const saveFamilyLogin = (name: string, role: FamilyLogin['role']) =>
  updateSettings({ familyLogin: { name: name.trim().slice(0, 40), role, at: Date.now() }, familyLoggedOut: false });
export const clearFamilyLogin = () => updateSettings({ familyLogin: undefined, familyLoggedOut: true });

/**
 * Family Plan opens with a simple demo login: a name and a role (parent or child). No password — and the screen says
 * so: this is not secure sign-in, it only picks which Family screen this phone shows. Saved on this phone only.
 */
export default function RoleLogin({ initialName = '' }: { initialName?: string }) {
  const t = useTranslations('family.login');
  const [name, setName] = useState(initialName);
  const [error, setError] = useState(false);

  async function choose(role: FamilyLogin['role']) {
    if (!name.trim()) return setError(true);
    await saveFamilyLogin(name, role);
  }

  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm" data-testid="role-login">
      <h2 className="text-xl font-bold">{t('title')}</h2>
      <p className="rounded-xl border-2 border-amber-600 bg-amber-50 p-3 font-semibold text-amber-950" data-testid="role-login-demo-note">
        {t('demoNote')}
      </p>
      <label className="block">
        <span className="font-semibold">{t('name')}</span>
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(false);
          }}
          maxLength={40}
          autoComplete="off"
          data-testid="role-name"
          className="mt-1 min-h-12 w-full rounded-xl border-2 border-slate-400 px-3 text-lg"
        />
      </label>
      <p className="font-semibold">{t('who')}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" data-testid="role-parent" onClick={() => choose('parent')} className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl bg-teal-800 px-2 text-xl font-bold text-white">
          <Icon name="heart" size={28} /> {t('parent')}
        </button>
        <button type="button" data-testid="role-child" onClick={() => choose('child')} className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-4 border-teal-800 bg-white px-2 text-xl font-bold text-teal-900">
          <Icon name="users" size={28} /> {t('child')}
        </button>
      </div>
      {error && (
        <p role="alert" className="font-semibold text-red-800" data-testid="role-error">
          {t('needName')}
        </p>
      )}
      <p className="text-sm text-slate-700">{t('local')}</p>
    </section>
  );
}

/** "Logged in as …" with "Log out / change role" (one phone can switch on stage). */
export function RoleBar({ login, role }: { login: FamilyLogin | null; role: FamilyLogin['role'] }) {
  const t = useTranslations('family.login');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-100 p-3" data-testid="role-bar" data-role={role}>
      <p className="min-w-0 font-semibold">{t('as', { name: login?.name ?? '', role: t(role) })}</p>
      <button type="button" data-testid="role-switch" onClick={() => void clearFamilyLogin()} className="min-h-11 rounded-xl border-2 border-slate-500 bg-white px-3 font-semibold">
        {t('switch')}
      </button>
    </div>
  );
}
