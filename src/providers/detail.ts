import { ellipsize, singleLine } from '../shared/text';

const MAX_DETAIL = 180;
const MAX_INPUT = 20_000;
const MASK = '[redacted]';

/** "Bearer token required" is prose; "Bearer abc" is a credential. */
const BEARER =
  /\b(Bearer)\s+(?!(?:tokens?|auth\w*|scheme|realm|header|credentials?|is|was|or|and|in|for|not|required|missing|invalid)\b)[^\s"',;]+/gi;
const SECRET_SHAPES = [
  /\b(?:[a-z]+_)*sk[-_][\w*.-]{4,}/gi, // sk-…, noc_sk_…, oc_sk_…
  /\bAIza[\w-]{10,}/g,
  /\beyJ[\w-]{8,}(?:\.[\w-]+)*/g, // JWT
  /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi,
];

/** Long and random, unlike hyphenated model names and dates. */
function looksRandom(token: string): boolean {
  return token
    .split(/[-_]/)
    .some((s) => /\d/.test(s) && (s.length >= 16 ? /[a-z]/i.test(s) : s.length >= 12 && /[a-z]/.test(s) && /[A-Z]/.test(s)));
}

function redact(text: string, secrets: readonly string[]): string {
  const known = new Set(secrets.filter(Boolean).flatMap((s) => [s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s)]));
  let out = text;
  for (const secret of [...known].sort((a, b) => b.length - a.length)) {
    const literal = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A short value such as "1" is only masked where it stands alone.
    out = out.replace(new RegExp(secret.length < 8 ? `(?<![\\w-])${literal}(?![\\w-])` : literal, 'g'), MASK);
  }
  out = out.replace(BEARER, `$1 ${MASK}`);
  for (const shape of SECRET_SHAPES) out = out.replace(shape, MASK);
  return out.replace(/[\w+=-]{20,}/g, (token) => (looksRandom(token) ? MASK : token));
}

/** Cut between words, so that no recognizable secret loses its tail. */
const clip = (text: string) => (text.length > MAX_INPUT ? text.slice(0, MAX_INPUT).replace(/\S*$/, '') : text);

/** One short line that is safe to show: no credentials, control characters or excess length. */
export function sanitizeDetail(text: string, secrets: readonly string[]): string | undefined {
  // Twice, because tidying whitespace can change what either pass sees.
  return ellipsize(redact(singleLine(redact(clip(text), secrets)), secrets), MAX_DETAIL) || undefined;
}

type Fields = Record<string, unknown>;
const fieldsOf = (v: unknown): Fields => (v && typeof v === 'object' ? (v as Fields) : {});

/** Human-readable text of a message field: a string, a list of them, or an object holding one. */
function textOf(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object' || depth > 3) return '';
  if (Array.isArray(value)) return value.slice(0, 5).map((v) => textOf(v, depth + 1)).filter(Boolean).join('; ');
  const { message, msg, detail } = value as Fields;
  return textOf(message, depth + 1) || textOf(msg, depth + 1) || textOf(detail, depth + 1);
}

function plainText(body: string): string {
  if (!/^\s*<[!?a-z]/i.test(body)) return body;
  const title = /<title[^>]*>([^<]+)</i.exec(body)?.[1];
  return title ?? body.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
}

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function describe(body: string): string {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return plainText(clip(body));
  }
  const root = fieldsOf(Array.isArray(data) ? data[0] : data);
  const error = fieldsOf(root.error);
  const outer = textOf(root.message) || textOf(root.detail) || textOf(root.msg) || textOf(root.error_description);
  const message = textOf(root.error) || outer || textOf(data);
  const label = [error.code, error.type, error.status, root.code, root.type].find(
    (v): v is string => typeof v === 'string' && /^[a-z][\w.-]{2,63}$/i.test(v) && !/^(?:error|null|none)$/i.test(v),
  );
  // { error: "Bad Request", message: "Unknown model" }: the outer message is the specific one.
  const parts = [label, message, typeof root.error === 'string' ? outer : ''].filter((p): p is string => !!p);
  const distinct = parts.filter((p, i) => !parts.some((q, j) => j > i && letters(q).includes(letters(p))));
  if (distinct.length) return distinct.join(': ');
  return Object.keys(fieldsOf(data)).length ? body : '';
}

/** What an error response says went wrong, whichever common shape it has. */
export function errorDetail(body: string, secrets: readonly string[]): string | undefined {
  return sanitizeDetail(describe(body), secrets);
}
