/**
 * The expiry code EMBOSSED (pressed, not printed) into the foil of Bangladeshi medicine strips, e.g.
 * "P150625E0728", "5H02404E0728", "260813 E0228": a batch / manufacture part, then "E" + MMYY = the expiry month
 * and year (E0728 = 07/2028). It is shown only as a POSSIBLE expiry, to be checked on the strip.
 *
 * Where the code comes from: the AI reading (asked for it, then checked here), the user typing it from the strip,
 * or — rarely, because silver-on-silver relief defeats printed-text OCR — the on-phone OCR text when it contains a
 * clean code. A reading that does not fit E + a real month + a plausible year is never used.
 */
import type { PackDate } from './expiry';

/** OCR slips inside the 4 expiry digits (used only for the typed code and the AI answer, never for OCR text). */
const DIGIT: Record<string, string> = { O: '0', D: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', B: '8' };

/** Plausible expiry years. A strip from before 2020 or after 2045 is a misread. */
export const EMBOSS_MIN_YEAR = 2020;
export const EMBOSS_MAX_YEAR = 2045;

export interface EmbossedExpiry {
  date: PackDate;
  /** The code as read, normalised: "E0728". */
  code: string;
}

function toDate(mmyy: string): PackDate | null {
  const month = Number(mmyy.slice(0, 2));
  const year = 2000 + Number(mmyy.slice(2, 4));
  if (!/^\d{4}$/.test(mmyy) || month < 1 || month > 12 || year < EMBOSS_MIN_YEAR || year > EMBOSS_MAX_YEAR) return null;
  return { month, year };
}

/**
 * A clean embossed code inside OCR text: "E" + exactly 4 digits, right after 3+ code characters that include a digit
 * ("P150625E0728", "5H02404E0728") or as its own group after such a code ("260813 E0228"). Words such as
 * "TABLE0728" or a printed "Exp 0728" are not taken. The LAST such code wins (the expiry ends the code).
 */
export function embossedExpiryInText(text: string): EmbossedExpiry | null {
  let found: EmbossedExpiry | null = null;
  for (const m of text.toUpperCase().matchAll(/([A-Z0-9]{3,})\s?E(\d{4})(?!\d)/g)) {
    if (!/\d/.test(m[1]!) || /[A-Z]{3,}$/.test(m[1]!)) continue;
    const date = toDate(m[2]!);
    if (date) found = { date, code: `E${m[2]}` };
  }
  return found;
}

/**
 * The code as typed by the user or answered by the AI: the whole code ("P150625E0728"), just the end ("E0728",
 * "e 07 28"), or the 4 digits ("0728", "07/28"). Common look-alike letters in the digits are corrected (O → 0).
 */
export function parseExpiryCode(value: string | null | undefined): EmbossedExpiry | null {
  if (!value?.trim()) return null;
  const v = value.toUpperCase().replace(/[\s/.\-]/g, '');
  const tail = v.match(/E([0-9ODQILZSB]{4})$/)?.[1] ?? (/^[0-9ODQILZSB]{4}$/.test(v) ? v : null);
  if (!tail) return null;
  const digits = [...tail].map((c) => (/\d/.test(c) ? c : (DIGIT[c] ?? ''))).join('');
  const date = toDate(digits);
  return date ? { date, code: `E${digits}` } : null;
}
