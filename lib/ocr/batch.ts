/**
 * Batch / lot number, e.g. "Batch No.: 2405123", "B. No. MN24012", "B.N. 23K045", "Lot: 24A12", "ব্যাচ নং: ২৪০৫১২৩".
 * Returns the upper-cased code, or null. A batch code must contain at least one digit.
 */
import { normaliseOcrText } from './text';

const LABEL = String.raw`(?:\bbatch(?:\s*(?:no|number|#))?|\bb\s*\.?\s*no|\bb\s*\.\s*n\b\.?|\bb\/n|\blot(?:\s*(?:no|number|#))?|ব্যাচ(?:\s*(?:নং|নম্বর))?)`;
const BATCH = new RegExp(LABEL + String.raw`[\s.:#\-]*(?<code>[A-Za-z0-9][A-Za-z0-9\-\/]{1,15})`, 'i');
/** The label with nothing after it but other column labels ("Batch No.", "Batch No.  MFG. DATE  EXP. DATE"). */
const LABEL_HEADS_COLUMN = new RegExp(LABEL + String.raw`[\s.:#\-]*(?:(?:mfg|mfd|exp|date|dt)\b[\s.:,\-]*)*$`, 'i');

const NOT_A_CODE = /^(?:no|number|date|mfg|exp)$/i;
/** A date ("06/2025", "05-27") is never a batch code. */
const DATE_LIKE = /^\d{1,2}[\/\-.]\d{2,4}$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9\-\/]{1,15}$/;

/** Is a batch / lot label printed ("Batch No.", "B. No.", "Lot", "ব্যাচ নং")? */
export function hasBatchLabel(raw: string): boolean {
  return new RegExp(LABEL, 'i').test(normaliseOcrText(raw));
}

const isCode = (code: string | undefined): code is string =>
  Boolean(code && /\d/.test(code) && !NOT_A_CODE.test(code) && !DATE_LIKE.test(code));

/**
 * The batch code: on the label's line ("Batch No.: 2405123"), or — when the label stands alone on its line, as on-phone
 * OCR often splits it, or heads a column ("Batch No.  MFG. DATE  EXP. DATE" / "C2506  06/2025  05/2027") — the first
 * code at the start of the next non-empty line. Without this a readable batch number would be reported as missing.
 */
export function parseBatch(raw: string): string | null {
  const lines = normaliseOcrText(raw).split('\n');
  for (const line of lines) {
    const code = line.match(BATCH)?.groups?.code?.replace(/[\-\/]+$/, '');
    if (isCode(code)) return code.toUpperCase();
  }
  for (const [i, line] of lines.entries()) {
    if (!LABEL_HEADS_COLUMN.test(line)) continue;
    const next = lines.slice(i + 1).find((l) => l.trim());
    const code = next?.trim().split(/\s+/)[0]?.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (code && CODE.test(code) && isCode(code)) return code.toUpperCase();
  }
  return null;
}
