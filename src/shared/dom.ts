type Attrs = Record<string, string | boolean | undefined>;

/** Tiny element builder. Children are always text or nodes, so untrusted strings can never become markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c || c === '') el.append(c);
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
const SHIELD = 'M12 2.6 4.5 5.4v5.7c0 4.7 3.1 8.6 7.5 10.3 4.4-1.7 7.5-5.6 7.5-10.3V5.4L12 2.6Z';

/** Marks inside the shield, on the same 24-unit grid. */
const GLYPHS = {
  check: ['M8.4 12.1l2.5 2.5 4.8-5.2'],
  question: ['M9.8 9.6a2.25 2.25 0 1 1 3.3 2c-.7.4-1.1.8-1.1 1.6', 'M12 16v.1'],
  exclamation: ['M12 7.4v5.4', 'M12 16.2v.1'],
  cross: ['M9.3 8.9l5.4 5.4', 'M14.7 8.9l-5.4 5.4'],
  dots: ['M8.6 11.8v.1', 'M12 11.8v.1', 'M15.4 11.8v.1'],
  slash: ['M4 3.4l16 17.2'],
  star: ['M12 7.4l1.3 2.8 3 .4-2.2 2.1.6 3L12 14.2l-2.7 1.5.6-3-2.2-2.1 3-.4L12 7.4Z'],
} as const;
export type ShieldGlyph = keyof typeof GLYPHS;

/** A shield drawn in currentColor; the parts carry classes so that styles can fill it or recolour the mark. */
export function shieldIcon(size: number, glyph?: ShieldGlyph): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  const set = (el: Element, attrs: Record<string, string>) => {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  };
  set(svg, { viewBox: '0 0 24 24', width: String(size), height: String(size), 'aria-hidden': 'true' });
  const draw = (d: string, className: string, width: string) => {
    const path = document.createElementNS(SVG, 'path');
    set(path, {
      d, class: className, fill: 'none', stroke: 'currentColor',
      'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
    });
    svg.append(path);
  };
  draw(SHIELD, 'body', '1.8');
  for (const d of glyph ? GLYPHS[glyph] : []) draw(d, 'mark', '2.1');
  return svg;
}
