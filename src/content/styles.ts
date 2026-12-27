/**
 * Styles inside each shadow root. The page theme is mirrored onto
 * <html data-xas-theme> by theme.ts and read through :host-context().
 */
export const STYLES = `
:host {
  --ink: #0f1419; --muted: #536471; --line: #cfd9de; --surface: #fff; --hover: rgba(15,20,25,.07);
  --ai: #c01530; --ai-bg: rgba(224,36,64,.10); --un: #8a4b00; --un-bg: rgba(235,150,20,.16);
  --focus: #1d9bf0;
  font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px; line-height: 18px; color: var(--ink);
}
:host-context([data-xas-theme="dim"]) {
  --ink: #f7f9f9; --muted: #9aa8b4; --line: #38444d; --surface: #1c2a38; --hover: rgba(247,249,249,.10);
  --ai: #ff8d9a; --ai-bg: rgba(249,60,86,.20); --un: #ffc566; --un-bg: rgba(255,173,31,.17);
}
:host-context([data-xas-theme="dark"]) {
  --ink: #e7e9ea; --muted: #8b9096; --line: #2f3336; --surface: #0e1013; --hover: rgba(231,233,234,.10);
  --ai: #ff8490; --ai-bg: rgba(249,60,86,.20); --un: #ffc566; --un-bg: rgba(255,173,31,.16);
}
* { box-sizing: border-box; }
button {
  all: unset; box-sizing: border-box; cursor: pointer; font: inherit; color: inherit;
  -webkit-tap-highlight-color: transparent;
}
button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
button[disabled] { opacity: .5; cursor: default; }

.row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.chip {
  display: inline-flex; align-items: center; gap: 7px; min-width: 0; max-width: 100%; height: 24px;
  padding: 0 9px; border-radius: 6px; font-variant-numeric: tabular-nums;
}
.chip b { font-weight: 650; white-space: nowrap; }
.chip .reason { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }
.ai { color: var(--ai); background: var(--ai-bg); }
.uncertain { color: var(--un); background: var(--un-bg); }
.human, .pending, .error { color: var(--muted); }
.human, .pending { margin-left: -9px; }
.human b, .pending b { font-weight: 400; font-size: 12px; }
.human:hover, .error { background: var(--hover); }
.link { padding: 3px 8px; border-radius: 6px; color: var(--muted); white-space: nowrap; }
.link:hover { color: var(--ink); background: var(--hover); }

.shield {
  display: grid; place-items: center; width: 28px; height: 28px; margin: -4px 2px -4px 0;
  border-radius: 50%; color: var(--muted); opacity: .55;
}
.shield:hover, .shield:focus-visible { opacity: 1; background: var(--hover); color: var(--ink); }

.bar { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 8px 0; }
.bar .who { color: var(--muted); margin: 0 auto 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 24px; }
.bar .chip { flex: 0 1 auto; }

.pop {
  width: 288px; padding: 12px; border-radius: 12px; background: var(--surface); color: var(--ink);
  border: 1px solid var(--line); box-shadow: 0 8px 28px rgba(0,0,0,.22);
}
.pop:focus { outline: none; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.head b { font-size: 16px; line-height: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
.head .t-ai { color: var(--ai); } .head .t-uncertain { color: var(--un); }
.head .src { font-size: 12px; color: var(--muted); text-align: right; }
.why { margin: 4px 0 0; overflow-wrap: anywhere; }
.failure { font-size: 12px; color: var(--muted); }
.signals { display: flex; flex-wrap: wrap; gap: 4px; margin: 10px 0 0; padding: 0; list-style: none; }
.signals li { padding: 1px 7px; border-radius: 5px; font-size: 12px; background: var(--hover); }
.actions { display: flex; flex-wrap: wrap; gap: 2px; margin: 10px -6px -6px; padding-top: 6px; border-top: 1px solid var(--line); }
.actions button { padding: 5px 7px; border-radius: 6px; font-weight: 550; white-space: nowrap; }
.actions button:not([disabled]):hover { background: var(--hover); }

.toast {
  padding: 9px 14px; border-radius: 8px; background: var(--ink); color: var(--surface); font-weight: 550;
  box-shadow: 0 6px 20px rgba(0,0,0,.25);
}
`;
