import { h } from '../shared/dom';
import { button, createHost, type Host } from './ui';

export interface PopoverAction {
  id: string;
  label: string;
  disabled?: boolean;
  run(): void;
}

export interface PopoverModel {
  tone: string;
  title: string;
  source?: string;
  reason?: string;
  /** Why the latest re-diagnosis failed. */
  failure?: string;
  signals: string[];
  actions: PopoverAction[];
}

const WIDTH = 288;
const GAP = 6;

/** Single details popover shared by all posts, positioned in document coordinates so it scrolls along. */
export class Popover {
  postId: string | undefined;
  private host: Host | undefined;
  private opener: HTMLElement | undefined;

  constructor() {
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  open(postId: string, anchor: HTMLElement, model: PopoverModel): void {
    this.close();
    this.postId = postId;
    this.opener = anchor;
    this.host = createHost('popover');
    Object.assign(this.host.el.style, { position: 'absolute', zIndex: '2147483000', width: `${WIDTH}px` });
    document.body.append(this.host.el);
    this.update(model);
    this.place(anchor);
    this.host.el.shadowRoot!.querySelector<HTMLElement>('.pop')!.focus({ preventScroll: true });
  }

  update(model: PopoverModel): void {
    this.host?.render(JSON.stringify(model), () =>
      h(
        'div',
        { class: 'pop', role: 'dialog', 'aria-label': model.title, tabindex: '-1' },
        h(
          'div',
          { class: 'head' },
          h('b', { class: `t-${model.tone}` }, model.title),
          model.source ? h('span', { class: 'src' }, model.source) : null,
        ),
        model.reason ? h('p', { class: 'why' }, model.reason) : null,
        model.failure ? h('p', { class: 'why failure' }, model.failure) : null,
        model.signals.length
          ? h('ul', { class: 'signals' }, ...model.signals.map((s) => h('li', {}, s)))
          : null,
        h(
          'div',
          { class: 'actions' },
          ...model.actions.map((a) => {
            const el = button('', a.label, a.run, { 'data-action': a.id });
            el.disabled = !!a.disabled;
            return el;
          }),
        ),
      ),
    );
  }

  close(): void {
    this.host?.el.remove();
    this.host = undefined;
    this.postId = undefined;
    this.opener = undefined;
  }

  destroy(): void {
    this.close();
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
  }

  private place(anchor: HTMLElement): void {
    const el = this.host!.el;
    const a = anchor.getBoundingClientRect();
    const height = el.getBoundingClientRect().height;
    const below = a.bottom + GAP + height <= window.innerHeight || a.top < height + GAP;
    const top = below ? a.bottom + GAP : a.top - GAP - height;
    const left = Math.max(8, Math.min(a.left, document.documentElement.clientWidth - WIDTH - 8));
    el.style.top = `${top + window.scrollY}px`;
    el.style.left = `${left + window.scrollX}px`;
  }

  private readonly onPointerDown = (e: Event): void => {
    if (!this.host) return;
    const path = e.composedPath();
    // A press on the opener reaches its click handler, which toggles.
    if (!path.includes(this.host.el) && !(this.opener && path.includes(this.opener))) this.close();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.host) return;
    e.stopPropagation();
    const opener = this.opener;
    this.close();
    opener?.shadowRoot?.querySelector<HTMLElement>('button')?.focus();
  };
}

export function showToast(text: string): void {
  document.querySelector('[data-xas-host="toast"]')?.remove();
  const host = createHost('toast');
  Object.assign(host.el.style, {
    position: 'fixed',
    zIndex: '2147483001',
    bottom: '32px',
    left: '50%',
    transform: 'translateX(-50%)',
  });
  host.render(text, () => h('div', { class: 'toast', role: 'status' }, text));
  document.body.append(host.el);
  setTimeout(() => host.el.remove(), 1800);
}
