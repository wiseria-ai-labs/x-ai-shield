import { h } from '../shared/dom';
import { THRESHOLD } from '../shared/settings';

export interface Control<T> {
  el: HTMLElement;
  /** Reflect external state without firing the change handler. */
  set(value: T): void;
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void): Control<boolean> {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': label });
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  return { el: input, set: (v) => void (input.checked = v) };
}

let segments = 0;

export function segmented<T extends string>(
  label: string,
  choices: readonly { value: T; label: string }[],
  value: T,
  onChange: (v: T) => void,
): Control<T> {
  // Not the label: two controls may share one, and would then uncheck each other.
  const name = `seg-${segments++}`;
  const inputs = choices.map((c) => {
    const input = h('input', { type: 'radio', name, value: c.value });
    input.checked = c.value === value;
    input.addEventListener('change', () => input.checked && onChange(c.value));
    return input;
  });
  return {
    el: h(
      'div',
      { class: 'segmented', role: 'radiogroup', 'aria-label': label },
      ...choices.map((c, i) => h('label', {}, inputs[i]!, c.label)),
    ),
    set: (v) => {
      for (const input of inputs) input.checked = input.value === v;
    },
  };
}

export function thresholdSlider(label: string, value: number, onChange: (v: number) => void): Control<number> {
  const input = h('input', {
    type: 'range',
    min: String(THRESHOLD.min),
    max: String(THRESHOLD.max),
    step: String(THRESHOLD.step),
    'aria-label': label,
  });
  const output = h('output', {});
  const show = (v: number) => {
    input.value = String(v);
    output.textContent = String(v);
  };
  show(value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener('input', () => {
    output.textContent = input.value;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      onChange(Number(input.value));
    }, 100);
  });
  return {
    el: h('div', { class: 'range' }, input, output),
    // A refresh arriving mid-drag must not yank the thumb back.
    set: (v) => void (timer === undefined && show(v)),
  };
}

export function field(label: string, control: Node): HTMLElement {
  return h('div', { class: 'field' }, h('span', {}, label), control);
}
