'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import ReadAloud from '@/components/ReadAloud';
import SignalBadge from '@/components/SignalBadge';
import { useFoodName } from '@/components/diabetes/useFoodName';
import { sharePlate, type ReceivedPlate, type ReceivedReaction } from '@/lib/family/client';
import { http } from '@/lib/family/local';
import { REACTION_EMOJI, REACTION_MESSAGES, type PlatePayload, type ReactionEmoji, type ReactionMessage } from '@/lib/family/plate';
import { platePhotoFrom } from '@/lib/family/plate-local';
import { randomId } from '@/lib/family/crypto';
import { familyPremiumActive } from '@/lib/premium/family';
import { ME, type Meal } from '@/lib/store/db';
import { useFamily } from './useFamily';

const card = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm';

/** The plate payload: food names, the signal colour and (only if chosen) a small photo. Nothing else. */
export function platePayload(meal: Meal, name: (cls: string) => string, photo: string | null): PlatePayload {
  return {
    sid: randomId(),
    foods: meal.foods.map((f) => ({ cls: f.modelClass, name: name(f.modelClass) })),
    signal: meal.signal,
    takenAt: meal.takenAt,
    ...(photo ? { photo } : {}),
  };
}

/**
 * After a plate scan on the parent's own phone (Premium, with at least one approved family member): "Share with
 * family". The photo is included only if the parent ticks the box, downscaled to 640 px.
 */
export function SharePlateButton({
  meal,
  hasPhoto,
  getPhoto,
}: {
  meal: Meal;
  hasPhoto: boolean;
  getPhoto: () => (CanvasImageSource & { width: number; height: number }) | null;
}) {
  const t = useTranslations('family.plate');
  const name = useFoodName();
  const { ready, state, connected, demoMode, save } = useFamily();
  const [withPhoto, setWithPhoto] = useState(false);
  const [status, setStatus] = useState<'idle' | 'busy' | 'shared' | 'failed'>('idle');
  const members = Object.keys(state?.members ?? {}).length;
  if (!ready || !connected || !state || state.removed || state.role !== 'parent' || !members || meal.personId !== ME) return null;
  if (!familyPremiumActive({ demoMode })) return null;
  return (
    <section className={card} data-testid="plate-share">
      <p className="font-semibold">{t('shareIntro')}</p>
      {hasPhoto && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" data-testid="plate-share-photo" checked={withPhoto} onChange={(e) => setWithPhoto(e.target.checked)} className="size-6 shrink-0 accent-teal-800" />
          <span>{t('includePhoto')}</span>
        </label>
      )}
      <button
        type="button"
        data-testid="plate-share-button"
        disabled={status === 'busy' || status === 'shared'}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60"
        onClick={async () => {
          setStatus('busy');
          try {
            const photo = withPhoto && hasPhoto ? getPhoto() : null;
            const small = photo ? platePhotoFrom(photo) : null;
            await save(await sharePlate(http, state, platePayload(meal, name, small)));
            setStatus('shared');
          } catch {
            setStatus('failed');
          }
        }}
      >
        <Icon name="users" size={20} /> {t('share')}
      </button>
      <p className="text-sm text-slate-700">{t('sharePrivacy')}</p>
      {(status === 'shared' || status === 'failed') && (
        <p role="status" data-testid="plate-share-status" className={status === 'shared' ? 'text-green-800' : 'text-red-800'}>
          {t(status)}
        </p>
      )}
    </section>
  );
}

/** Child's phone: plates the parent shared, each with the 4 emoji and preset messages to react. */
export function PlateFeed({
  plates,
  parentLabel,
  onReact,
}: {
  plates: ReceivedPlate[];
  parentLabel: string;
  onReact: (sid: string, emoji: ReactionEmoji, msg: ReactionMessage) => Promise<void>;
}) {
  const t = useTranslations('family.plate');
  if (!plates.length) return null;
  return (
    <section className="space-y-3" data-testid="plate-feed">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="plate" size={20} /> {t('feedTitle', { parent: parentLabel })}
      </h3>
      {plates.map((p) => (
        <PlateCard key={p.sid} plate={p} parentLabel={parentLabel} onReact={onReact} />
      ))}
    </section>
  );
}

function PlateCard({
  plate,
  parentLabel,
  onReact,
}: {
  plate: ReceivedPlate;
  parentLabel: string;
  onReact: (sid: string, emoji: ReactionEmoji, msg: ReactionMessage) => Promise<void>;
}) {
  const t = useTranslations('family.plate');
  const ts = useTranslations('diabetes.signal');
  const tf = useTranslations('diabetes.foods');
  const format = useFormatter();
  const [emoji, setEmoji] = useState<ReactionEmoji | null>(null);
  const [msg, setMsg] = useState<ReactionMessage>('wellDone');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const foods = plate.foods.map((f) => (f.cls && tf.has(f.cls) ? tf(f.cls) : f.name)).join(', ');
  const summary = t('plateLine', { parent: parentLabel, foods: foods || t('noFoods') });
  return (
    <article className={card} data-testid="plate-card" data-signal={plate.signal}>
      <p className="text-sm text-slate-700">{format.dateTime(plate.takenAt, { dateStyle: 'medium', timeStyle: 'short' })}</p>
      {plate.photo && (
        // eslint-disable-next-line @next/next/no-img-element -- a small data URL received on this phone
        <img src={plate.photo} alt={t('photoAlt', { parent: parentLabel })} data-testid="plate-photo" className="max-h-64 w-full rounded-xl object-cover" />
      )}
      <p className="font-semibold">{summary}</p>
      <SignalBadge signal={plate.signal} label={ts(plate.signal)} />
      <ReadAloud text={`${summary} ${ts(plate.signal)}`} />
      {plate.reacted ? (
        <p role="status" data-testid="plate-reacted" className="font-semibold text-green-800">
          {t('youReacted', { emoji: plate.reacted.emoji, message: t(`messages.${plate.reacted.msg}`) })}
        </p>
      ) : (
        <div className="space-y-2">
          <p className="font-semibold">{t('reactTitle')}</p>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t('reactTitle')}>
            {REACTION_EMOJI.map((e, i) => (
              <button
                key={e}
                type="button"
                role="radio"
                aria-checked={emoji === e}
                aria-label={t(`emoji.${i}`)}
                data-testid={`plate-emoji-${i}`}
                onClick={() => setEmoji(e)}
                className={`min-h-12 rounded-xl border-2 text-2xl ${emoji === e ? 'border-teal-800 bg-teal-50' : 'border-slate-300'}`}
              >
                {e}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {REACTION_MESSAGES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={msg === m}
                data-testid={`plate-msg-${m}`}
                onClick={() => setMsg(m)}
                className={`min-h-11 rounded-xl border-2 px-2 text-sm font-semibold ${msg === m ? 'border-teal-800 bg-teal-50 text-teal-900' : 'border-slate-300'}`}
              >
                {t(`messages.${m}`)}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!emoji || busy}
            data-testid="plate-react-send"
            className="min-h-12 w-full rounded-xl bg-teal-800 px-4 font-bold text-white disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              try {
                await onReact(plate.sid, emoji!, msg);
                setFailed(false);
              } catch {
                setFailed(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('reactSend', { parent: parentLabel })}
          </button>
          {failed && <p className="text-red-800">{t('failed')}</p>}
        </div>
      )}
    </article>
  );
}

/** Parent's phone: the family's reactions to shared plates. */
export function ReactionList({ reactions }: { reactions: ReceivedReaction[] }) {
  const t = useTranslations('family.plate');
  if (!reactions.length) return null;
  return (
    <section className={card} data-testid="plate-reactions">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="plate" size={20} /> {t('reactionsTitle')}
      </h3>
      <ul className="space-y-1">
        {reactions.slice(0, 5).map((r) => (
          <li key={r.id} data-testid="plate-reaction">
            {t('reactionLine', { name: r.fromName, emoji: r.emoji, message: t(`messages.${r.msg}`) })}
          </li>
        ))}
      </ul>
    </section>
  );
}
