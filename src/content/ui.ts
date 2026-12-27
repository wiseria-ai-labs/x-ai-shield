import { h, shieldIcon, type ShieldGlyph } from '../shared/dom';
import { STYLES } from './styles';
import type { ChipModel, ShieldModel, ShieldState } from './state';

export type HostKind = 'collapse' | 'bar' | 'shield' | 'popover' | 'toast';

let sheet: CSSStyleSheet | undefined;

function applyStyles(root: ShadowRoot): void {
  if ('adoptedStyleSheets' in root && 'replaceSync' in CSSStyleSheet.prototype) {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLES);
    }
    root.adoptedStyleSheets = [sheet];
  } else {
    (root as ShadowRoot).append(h('style', {}, STYLES));
  }
}

/** Events that would otherwise make X open the post, the lightbox or a keyboard shortcut. */
const CONTAINED = ['click', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'keydown', 'keyup', 'keypress'];

export interface Host {
  el: HTMLElement;
  /** Replace the contents, unless `key` says nothing changed. */
  render(key: string, build: () => Node): void;
}

export function createHost(kind: HostKind): Host {
  const el = h('div', { 'data-xas-host': kind });
  const root = el.attachShadow({ mode: 'open' });
  applyStyles(root);
  for (const type of CONTAINED) el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  let content: ChildNode | undefined;
  let current: string | undefined;
  return {
    el,
    render(key, build) {
      if (key === current) return;
      current = key;
      const next = build() as ChildNode;
      const hadFocus = !!root.activeElement;
      if (content) content.replaceWith(next);
      else root.append(next);
      content = next;
      if (!hadFocus) return;
      const target = next instanceof HTMLButtonElement ? next : (next as HTMLElement).querySelector?.<HTMLElement>('button');
      // The user may have scrolled on while the diagnosis was running.
      target?.focus({ preventScroll: true });
    },
  };
}

export function button(className: string, label: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const el = h('button', { type: 'button', class: className, ...attrs }, label);
  el.addEventListener('click', (e) => {
    e.preventDefault();
    onClick();
  });
  return el;
}

function chip(model: ChipModel, onClick: () => void): HTMLButtonElement {
  const title = model.title ?? model.reason;
  const el = button(`chip ${model.tone}`, '', onClick, {
    'aria-haspopup': 'dialog',
    ...(title ? { title } : {}),
  });
  el.append(h('b', {}, model.label));
  if (model.reason) el.append(h('span', { class: 'reason' }, model.reason));
  return el;
}

export function collapseRow(label: string, onClick: () => void): HTMLElement {
  return h('div', { class: 'row' }, button('link', label, onClick));
}

export function foldBar(
  model: ChipModel,
  handle: string,
  labels: { expand: string; block?: string },
  on: { open(): void; expand(): void; block(): void },
): HTMLElement {
  return h(
    'div',
    { class: 'bar' },
    chip(model, on.open),
    h('span', { class: 'who' }, handle ? `@${handle}` : ''),
    button('link', labels.expand, on.expand),
    labels.block ? button('link', labels.block, on.block) : null,
  );
}

const SHIELD_GLYPHS: Record<ShieldState, ShieldGlyph | undefined> = {
  idle: undefined,
  scanning: 'dots',
  human: 'check',
  uncertain: 'question',
  ai: 'exclamation',
  blocked: 'cross',
  trusted: 'star',
  error: 'slash',
};

export function shieldButton({ state, label, details }: ShieldModel, onClick: () => void): HTMLElement {
  const el = button('shield', '', onClick, {
    title: label,
    'aria-label': label,
    'data-state': state,
    ...(details ? { 'aria-haspopup': 'dialog' } : {}),
  });
  el.append(shieldIcon(18, SHIELD_GLYPHS[state]));
  return el;
}
