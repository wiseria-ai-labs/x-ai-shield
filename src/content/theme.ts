export type Theme = 'light' | 'dim' | 'dark';

/** X has no theme attribute; the body background is the only reliable signal. */
export function themeFromBackground(color: string): Theme {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (!m) return 'light';
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luminance > 128) return 'light';
  return luminance > 14 ? 'dim' : 'dark';
}

export function syncTheme(): void {
  const theme = themeFromBackground(getComputedStyle(document.body).backgroundColor);
  const root = document.documentElement;
  if (root.getAttribute('data-xas-theme') !== theme) root.setAttribute('data-xas-theme', theme);
}
