import { useTranslations } from 'next-intl';
import Icon from '@/components/Icon';
import skinMeta from '@/public/models/skin.json';

/**
 * Data credits for the skin model. Licence text is read straight from public/models/skin.json so it
 * always matches what the model was trained under. DOIs follow Mendeley Data's scheme
 * (10.17632/<dataset id>.<version>) for the dataset records named in notebooks/README.md. Author names
 * are not recorded there, so each entry links to the dataset page instead of naming authors.
 */
const SKIN_DATASETS = [
  { source: 'scabies_benchmark', doi: '10.17632/6scrcbtzbx.1', page: 'https://data.mendeley.com/datasets/6scrcbtzbx/1' },
  { source: 'skindisnet', doi: '10.17632/yj3md44hxg.2', page: 'https://data.mendeley.com/datasets/yj3md44hxg/2' },
] as const;

export function skinDatasetCredits() {
  return SKIN_DATASETS.map((d) => {
    const m = skinMeta.datasets.find((x) => x.source === d.source);
    if (!m) throw new Error(`skin.json has no dataset ${d.source}`);
    return { ...d, licence: m.licence };
  });
}

const link = 'inline-flex min-h-11 items-center break-all font-semibold text-teal-800 underline underline-offset-4';

export default function DataCredits() {
  const t = useTranslations('about.credits');
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" data-testid="about-credits">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="info" size={20} />
        {t('title')}
      </h2>
      <p>{t('skinIntro')}</p>
      <ul className="space-y-3">
        {skinDatasetCredits().map((d) => (
          <li key={d.source} className="space-y-1 rounded-xl border border-slate-200 p-3" data-testid={`credit-${d.source}`}>
            <p className="font-bold">{t(`datasets.${d.source}`)}</p>
            <p className="text-sm">
              <span className="font-semibold">{t('licence')}: </span>
              <span data-testid="credit-licence">{d.licence}</span>
            </p>
            <p className="text-sm">
              <span className="font-semibold">{t('doi')}: </span>
              <a href={`https://doi.org/${d.doi}`} className={link} rel="noopener noreferrer" target="_blank">
                {d.doi}
              </a>
            </p>
            <a href={d.page} className={`${link} text-sm`} rel="noopener noreferrer" target="_blank">
              {t('authors')}
            </a>
          </li>
        ))}
      </ul>
      <p className="text-sm font-semibold" data-testid="credit-prototype">{t('prototype')}</p>
    </section>
  );
}
