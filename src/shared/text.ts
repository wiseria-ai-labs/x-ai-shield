const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const ALNUM = /[\p{L}\p{N}]/gu;

/** Longest post text sent to a classifier, in code points. */
export const TEXT_MAX = 1500;
/** Longest quoted or parent text, which only gives context. */
export const CONTEXT_MAX = 500;

export const MIN_CJK = 14;
export const MIN_ALNUM = 30;

/** Truncate by code point so surrogate pairs are never split. */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

/** Truncate by code point, marking the cut. */
export function ellipsize(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** Collapse to one line; control and bidi-override characters could garble the surrounding UI. */
export function singleLine(text: string): string {
  return text.replace(/[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Too little prose to be worth a classifier call (D11). */
export function isShortText(text: string): boolean {
  const body = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/^\s*(?:@\w{1,15}\s+)+/, '')
    .replace(/^\s*@\w{1,15}\s*$/, '');
  const cjk = body.match(CJK)?.length ?? 0;
  // Keycap emoji such as 1️⃣ contain a plain digit; drop them before counting.
  const alnum = body.replace(/[0-9#*]\uFE0F?\u20E3/gu, '').replace(CJK, '').match(ALNUM)?.length ?? 0;
  return cjk < MIN_CJK && alnum < MIN_ALNUM;
}
