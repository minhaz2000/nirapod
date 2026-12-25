/** Everything read from a medicine-pack photo, in one place. */
import { parseBatch } from './batch';
import { embossedExpiryInText, parseExpiryCode } from './emboss';
import { parseDateValue, parsePackDates, type PackDates } from './expiry';
import { parsePrice, type PrintedPrice } from './price';
import { parseRegistration } from './registration';
import { normaliseOcrText } from './text';
import type { OcrLine, OcrWord } from './tesseract';

export interface PackReading {
  text: string;
  dates: PackDates;
  batch: string | null;
  price: PrintedPrice | null;
  registration: string | null;
  /** Likely brand names, best first (largest printed text first; two-word brands such as "No Pain" kept whole). */
  brandCandidates: string[];
  /** Where the text came from: the vision model (verified against the database) or on-phone OCR. */
  source?: 'vision' | 'ocr';
  /** Fields the vision model read (empty when OCR was used). Never trusted on their own. */
  fields?: { generic: string; strength: string; form: string; manufacturer: string; brand?: string };
}

const STOP_WORDS = new Set(
  `tablet tablets tab tabs capsule capsules cap caps syrup suspension injection cream ointment drops
   usp bp mg ml mcg gm each film coated contains contain pharmaceuticals pharmaceutical pharma ltd limited plc
   laboratories laboratory industries company bangladesh dhaka gazipur batch lot mfg mfd exp expiry date
   mrp price retail taka reg dar lic licence license store keep below cool dry place away light children reach
   only rx prescription use before best dose dosage see leaf insert manufactured marketed by for the and of in
   with from per strip pack box`.split(/\s+/),
);

/** Short words that are part of real brands ("No Pain", "Ace", "Max"); kept when next to another word. */
const isWord = (w: string) => /^[A-Za-z][A-Za-z0-9\-]*$/.test(w) && !/\d{2,}/.test(w);
const clean = (raw: string) => raw.replace(/^[^A-Za-z]+|[^A-Za-z0-9]+$/g, '');

/**
 * Brand phrases from one printed line: the whole line (up to 3 words) and adjacent pairs, so a two-word brand
 * ("No Pain") is tried as written and joined ("NoPain" — matched against "Nopain"), plus single words of 3+ letters.
 * Pack words such as "Tablet" or "Ltd" end a phrase.
 */
export function phrasesFromLine(line: string): string[] {
  const out: string[] = [];
  const runs: string[][] = [[]];
  for (const raw of line.split(/\s+/)) {
    const w = clean(raw);
    if (!w || !isWord(w) || STOP_WORDS.has(w.toLowerCase())) {
      if (runs.at(-1)!.length) runs.push([]);
      continue;
    }
    runs.at(-1)!.push(w);
  }
  for (const run of runs) {
    if (!run.length) continue;
    if (run.length >= 2 && run.length <= 3) out.push(run.join(' '));
    for (let i = 0; i + 1 < run.length; i++) out.push(`${run[i]} ${run[i + 1]}`);
    for (const w of run) if (w.length >= 3) out.push(w);
  }
  return [...new Set(out)];
}

/** Brand candidates: lines by printed size (largest first), each split into phrases. */
export function brandCandidates(words: readonly OcrWord[], text: string, max = 8, lines: readonly OcrLine[] = []): string[] {
  let source: string[];
  if (lines.length) {
    // Confident lines first, largest first. A big brand line read with low confidence ("Comets" for "Comet 500" in a
    // dim photo) is kept after them instead of being dropped: the database match decides whether it is a brand.
    const bySize = [...lines].sort((a, b) => b.height - a.height);
    source = [...bySize.filter((l) => l.confidence >= 30), ...bySize.filter((l) => l.confidence < 30 && l.confidence >= 5)].map((l) => l.text);
  } else if (words.length) {
    source = [...words].filter((w) => w.confidence >= 40).sort((a, b) => b.height - a.height).map((w) => w.text);
  } else {
    source = normaliseOcrText(text).split('\n');
  }
  const out: string[] = [];
  for (const line of source) {
    for (const p of phrasesFromLine(line)) {
      if (!out.some((o) => o.toLowerCase() === p.toLowerCase())) out.push(p);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Printed, labelled dates first; otherwise a clean embossed strip code in the text ("…E0728") as a possible expiry. */
function datesFromText(text: string): PackDates {
  const dates = parsePackDates(text);
  if (dates.exp) return dates;
  const code = embossedExpiryInText(text);
  return code ? { ...dates, exp: code.date, expCode: code.code } : dates;
}

export function readPack(text: string, words: readonly OcrWord[] = [], lines: readonly OcrLine[] = []): PackReading {
  return {
    text,
    dates: datesFromText(text),
    batch: parseBatch(text),
    price: parsePrice(text),
    registration: parseRegistration(text),
    brandCandidates: brandCandidates(words, text, 8, lines),
    source: 'ocr',
  };
}

/** One on-phone OCR pass over the pack photo. */
export interface OcrPass {
  text: string;
  words?: readonly OcrWord[];
  lines?: readonly OcrLine[];
}

const dateScore = (d: PackDates) => (d.exp ? 2 : 0) + (d.mfg ? 1 : 0);

/**
 * One reading from several OCR passes over the same photo (the normal pass, then a careful pass on a binarized
 * image when the first missed the expiry or read little). Dates come from ONE pass — the one that read the most
 * (EXP before MFG; the first pass wins a tie) — so an MFG of one pass is never paired with an EXP of another.
 * Brand phrases come from all printed lines together, largest first.
 */
export function readPackPasses(passes: readonly OcrPass[]): PackReading {
  if (passes.length === 1) return readPack(passes[0]!.text, passes[0]!.words, passes[0]!.lines);
  const readings = passes.map((p) => readPack(p.text, p.words, p.lines));
  const dates = readings.reduce((best, r) => (dateScore(r.dates) > dateScore(best) ? r.dates : best), readings[0]!.dates);
  const first = <T>(get: (r: PackReading) => T | null) => readings.map(get).find((v) => v !== null) ?? null;
  const text = passes.map((p) => p.text).join('\n');
  return {
    text,
    dates,
    batch: first((r) => r.batch),
    price: first((r) => r.price),
    registration: first((r) => r.registration),
    brandCandidates: brandCandidates(
      passes.flatMap((p) => p.words ?? []),
      text,
      8,
      passes.flatMap((p) => p.lines ?? []),
    ),
    source: 'ocr',
  };
}

/** Should the phone read the photo a second time, more carefully? Only when the first pass missed something. */
const DATE_LABEL = /\b(?:exp|mfg|mfd|expiry|use\s*before)\b|মেয়াদ|উৎপাদন/i;

export function needsCarefulPass(r: PackReading): boolean {
  // A missing expiry matters only when one is printed (a label was seen): strips carry it embossed, not printed.
  const expMissing = !r.dates.exp && DATE_LABEL.test(normaliseOcrText(r.text));
  if (!(expMissing || !r.brandCandidates.length || !isUsefulPackText(r.text))) return false;
  // A blister side (lots of noise from the foil texture, nothing printed) gains nothing from a second, slow pass.
  const words = normaliseOcrText(r.text).split(/\s+/).filter((w) => /[A-Za-z\u0980-\u09FF]{2,}/.test(w)).length;
  return looksLikePrintedSide(r.text) || words < 12;
}

/** Fields read by the vision model (see app/api/pack/read). */
export interface VisionPackFields {
  brand: string;
  generic: string;
  strength: string;
  dosage_form: string;
  manufacturer: string;
  expiry_date: string;
  manufacturing_date: string;
  batch_number: string;
  dar_number: string;
  /** The code pressed into a strip's foil, e.g. "P150625E0728" (checked against the E + MMYY rule here). */
  embossed_code?: string;
  visible_text: string;
}

/**
 * A reading from the vision model's answer. Dates come from the labelled text first ("EXP 08/2027" in the
 * transcription), then from the labelled fields; an unlabelled date is never taken as the expiry.
 */
export function readingFromVision(f: VisionPackFields): PackReading {
  const text = f.visible_text || [f.brand, f.generic, f.strength, f.dosage_form, f.manufacturer].filter(Boolean).join('\n');
  const fromText = parsePackDates(text);
  const printedExp = fromText.exp ?? parseDateValue(f.expiry_date, 'exp') ?? undefined;
  const mfg = fromText.mfg ?? parseDateValue(f.manufacturing_date, 'mfg') ?? undefined;
  // No printed expiry: the embossed strip code, only if it fits E + MMYY (the AI's answer is never trusted alone).
  const code = printedExp ? null : (parseExpiryCode(f.embossed_code) ?? embossedExpiryInText(`${f.embossed_code ?? ''}\n${text}`));
  const exp = printedExp ?? code?.date;
  const brands = [f.brand, ...brandCandidates([], text, 8)].filter(Boolean);
  return {
    text,
    dates: { ...(mfg ? { mfg } : {}), ...(exp ? { exp } : {}), ...(code ? { expCode: code.code } : {}) },
    batch: f.batch_number || parseBatch(text),
    price: parsePrice(text),
    registration: f.dar_number || parseRegistration(text),
    brandCandidates: brands.filter((b, i) => brands.findIndex((x) => x.toLowerCase() === b.toLowerCase()) === i),
    source: 'vision',
    fields: { generic: f.generic, strength: f.strength, form: f.dosage_form, manufacturer: f.manufacturer, brand: f.brand },
  };
}

/**
 * Adds the back / side of the pack to the front reading. Each date keeps its own label (MFG never becomes EXP);
 * the front's values win where both sides have one, and the brand phrases of the front stay first.
 */
export function mergeReadings(front: PackReading, back: PackReading): PackReading {
  const brands = [...front.brandCandidates, ...back.brandCandidates];
  const pick = <T>(a: T | null | undefined, b: T | null | undefined) => (a ?? b ?? null) as T | null;
  const fields =
    front.fields || back.fields
      ? {
          generic: front.fields?.generic || back.fields?.generic || '',
          strength: front.fields?.strength || back.fields?.strength || '',
          form: front.fields?.form || back.fields?.form || '',
          manufacturer: front.fields?.manufacturer || back.fields?.manufacturer || '',
          brand: front.fields?.brand || back.fields?.brand || '',
        }
      : undefined;
  // A printed, labelled expiry beats an embossed code from either side; otherwise the front's value wins.
  const expFrom = [front.dates, back.dates].filter((d) => d.exp).sort((a, b) => Number(Boolean(a.expCode)) - Number(Boolean(b.expCode)))[0];
  const mfg = front.dates.mfg ?? back.dates.mfg;
  return {
    text: `${front.text}\n${back.text}`,
    dates: { ...(mfg ? { mfg } : {}), ...(expFrom ? { exp: expFrom.exp } : {}), ...(expFrom?.expCode ? { expCode: expFrom.expCode } : {}) },
    batch: pick(front.batch, back.batch),
    price: pick(front.price, back.price),
    registration: pick(front.registration, back.registration),
    brandCandidates: brands.filter((b, i) => brands.findIndex((x) => x.toLowerCase() === b.toLowerCase()) === i).slice(0, 12),
    source: front.source === 'vision' || back.source === 'vision' ? 'vision' : 'ocr',
    fields,
  };
}

/** What the server needs to identify the medicine (no dates, batch or price). */
export function evidenceFromReading(r: PackReading): {
  source: 'vision' | 'ocr';
  brandTexts: string[];
  generic?: string;
  strength?: string;
  form?: string;
  manufacturer?: string;
  text: string;
} {
  return {
    source: r.source ?? 'ocr',
    brandTexts: r.brandCandidates,
    ...(r.fields?.generic ? { generic: r.fields.generic } : {}),
    ...(r.fields?.strength ? { strength: r.fields.strength } : {}),
    ...(r.fields?.form ? { form: r.fields.form } : {}),
    ...(r.fields?.manufacturer ? { manufacturer: r.fields.manufacturer } : {}),
    text: r.text,
  };
}

const PACK_WORDS = /\b(?:tab(?:let)?s?|cap(?:sule)?s?|syrup|suspension|injection|drops?|cream|ointment|gel|mg|mcg|ml|bp|usp|exp|expiry|mfg|mfd|batch|lot|ltd|limited|pharma\w*|laborator\w*|dar|mrp)\b/i;

/**
 * Did on-phone OCR read anything useful? A shiny foil strip or a blurred photo often gives a few random letters.
 * Useful = at least 2 words of 3+ letters plus a typical pack word (Tablet, mg, EXP, Ltd …), or 6+ word-like words.
 */
export function isUsefulPackText(text: string): boolean {
  const words = normaliseOcrText(text)
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, ''))
    .filter((w) => w.length >= 3);
  if (words.length < 2) return false;
  return PACK_WORDS.test(normaliseOcrText(text)) || (words.length >= 6 && words.filter((w) => /[aeiouy]/i.test(w)).length >= 4);
}

const STRENGTH_PRINTED = /\b\d+(?:\.\d+)?\s?(?:mg|mcg|ml|gm|iu)\b|[0-9০-৯]+\s?মি\s*[.ঃ:]?\s*(?:গ্রা|লি)/i;
const PRINTED_WORDS = /\b(?:tablets?|capsules?|syrup|suspension|injection|pharmaceuticals?|pharma|laborator(?:y|ies)|limited|ltd|usp|bp|plc)\b|ট্যাবলেট|ক্যাপসুল|ফার্মা|লিমিটেড|লিঃ/gi;

/**
 * Does the text come from the PRINTED side of a pack (name, strength, maker)? A strength ("20 mg", "১০ মি.গ্রা.")
 * or two different pack words (Tablet, Ltd, USP, ফার্মা …). The blister side of a strip — capsules or tablets in
 * their pockets, only an embossed code — gives OCR noise without these, and must never be matched to a medicine.
 */
export function looksLikePrintedSide(text: string): boolean {
  const t = normaliseOcrText(text);
  if (STRENGTH_PRINTED.test(t)) return true;
  const words = new Set((t.match(PRINTED_WORDS) ?? []).map((w) => w.toLowerCase().replace(/s$/, '')));
  return words.size >= 2;
}
