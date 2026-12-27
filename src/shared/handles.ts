/** Canonical handle (no @, lowercase), or null when it cannot be an X handle. */
export function normalizeHandle(raw: string): string | null {
  const handle = raw.trim().replace(/^@+/, '').trim().toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : null;
}
