# X AI Shield

**English** | [简体中文](README.zh-CN.md)

A Bring-Your-Own-Key (BYOK) Chrome extension (Manifest V3) that detects AI-generated and LLM-written posts on X (`x.com` / `twitter.com`) and marks them with a compact shield icon at the top-right of each post.

## Features

- **Minimal shield-only UI**: Displays detection status solely through a small shield icon next to each post's `...` menu—no inline text badges cluttering the timeline. Adapts automatically to X's Light, Dim, and Dark themes.
- **Hover & click details**: Hover over a shield to view the AI score and short reason. Click an undiagnosed shield to diagnose that post on demand, or click a diagnosed shield to open the details popover with the score, source, reason, detected signals, and quick actions (**Re-diagnose**, **Block account**, **Whitelist**).
- **Three display modes**:
  - **Badge** *(default)* — Marks posts with the shield icon without hiding content.
  - **Fold** — Collapses flagged posts into a single-line bar with score, reason, `@handle`, **Show post** / **Collapse**, and **Block account**.
  - **Hide** — Hides flagged posts across feeds and replies (the focal post on a `/status/` detail page is never folded or hidden, only marked).
- **Adjustable threshold & bilingual UI**: Tune the AI threshold from `50` to `95` (default `65`, step `5`). Cached posts update immediately when the threshold changes without re-calling the model. Switching **Reason language** (`中文` / `English`) updates both model explanations and the extension interface.
- **Two-stage detection & local cache**: Local zero-latency Stage 1 checks (whitelist, blocklist, 7-day / 3,000-post LRU cache, X native AI disclosure labels, repeat-account escalation, high-precision heuristics, and short-text skip) run before batching posts to your configured LLM.
- **Repeat-account auto-escalation**: Tracks distinct AI-flagged posts per account over a sliding 30-day window. Once an account reaches the trigger count (default `3`, configurable `2–10`), subsequent posts are flagged locally without spending extra tokens.
- **Account lists**: Manage your **Whitelist**, local **Blocklist** (applies only inside the extension; does not call X's native Block/Mute API), and **Escalated** repeat accounts in Settings.
- **Toolbar popup**: Quick toggles for **Enabled** and **Auto-scan**, display mode, threshold slider, active provider/model indicator, recent error details, and daily deduplicated stats (**Scanned**, **Flagged**, **Cache hits**).

## Screenshots

Screenshots use sample data.

### Timeline

<img src="docs/screenshots/timeline.png" alt="Timeline with X AI Shield indicators" width="560">

### Details Popover

<img src="docs/screenshots/timeline-detail.png" alt="Diagnosis details popover on a post" width="760">

### Toolbar Popup

<img src="docs/screenshots/popup.png" alt="X AI Shield toolbar popup" width="320">

### Settings

<img src="docs/screenshots/options.png" alt="X AI Shield settings page" width="640">

## Installation

Requires **Google Chrome 116+** (or a Chromium-based browser supporting Manifest V3).

1. Download `x-ai-shield-v0.2.0.zip` from the [GitHub Releases](https://github.com/wiseria-ai-labs/x-ai-shield/releases) page (or [build from source](#local-build)).
2. Unzip the archive to a permanent folder on your computer.
3. Open `chrome://extensions` and turn on **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the unzipped folder (the directory containing `manifest.json`).
5. Click the X AI Shield toolbar icon → **Settings**, choose a provider, enter your API key, optionally click **Test connection**, click **Save**, and reload open X tabs.

### Upgrading

Replace the contents of your unpacked extension folder with the new release's unzipped files (or a newly built `dist/`), click **Reload** on X AI Shield in `chrome://extensions`, and refresh open X tabs. Simply restarting Chrome may keep the previous background service worker active.

Settings from `v0.1.x` migrate automatically—existing URLs, API keys, models, custom headers, and active provider selection are preserved:
- `Gemini` → **Presets · Gemini**
- `OpenAI-compatible` → **Custom API · OpenAI**
- `Custom API` → **Custom API · Hosted diagnosis**

Upgrading from `v0.1.1` or earlier also updates the old default threshold (`75` → `65`) and clears legacy cache entries so posts are re-scored under the current rubric.

## Providers & Configuration

### Preset Providers

| Provider | Protocol | Default Base URL | Default Model |
|---|---|---|---|
| OpenCode Go | OpenAI | `https://opencode.ai/inference/go/openai/v1` | `deepseek-v4.1-flash-fast` |
| OpenAI | OpenAI | `https://api.openai.com/v1` | `gpt-4.1-mini` |
| Gemini *(default)* | Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` |
| Anthropic | Anthropic | `https://api.anthropic.com` | `claude-haiku-4-5` |
| DeepSeek | OpenAI | `https://api.deepseek.com/v1` | `deepseek-chat` |
| xAI | OpenAI | `https://api.x.ai/v1` | `grok-3-mini` |
| OpenRouter | OpenAI | `https://openrouter.ai/api/v1` | `deepseek/deepseek-v4.1-flash` |

Selecting a preset fills in its Base URL and default model automatically; both fields remain editable, and you can refresh the model list or enter another model ID at any time if a provider updates or retires a default model over time. Each provider stores its configuration independently, and clicking **Save** activates the selected one.

When **OpenCode Go** has never been saved before, the extension pre-populates a generated `x-opencode-session` header under **Custom headers**. You can inspect, edit, or remove it; once removed and saved, it will not be generated again.

### Custom API

| Protocol | Accepted Base URL | Diagnosis Request | Auth Header |
|---|---|---|---|
| OpenAI *(Chat Completions)* | Bare host, `…/v1`, or full `…/chat/completions` | `POST …/chat/completions` | `Authorization: Bearer` |
| Anthropic *(Messages)* | Bare host, `…/v1`, or full `…/v1/messages` | `POST …/v1/messages` | `x-api-key` |
| Gemini *(`generateContent`)* | Bare host or versioned root (e.g., `…/v1beta`) | `POST …/models/{model}:generateContent` | `x-goog-api-key` |
| Hosted diagnosis | Full endpoint URL | `POST {Base URL}` (see [Architecture](#architecture)) | `Authorization: Bearer` |

- Each protocol keeps its own saved configuration. Query parameters on the Base URL (such as `?api-version=...`) are preserved on every request (Hosted diagnosis posts to the Base URL verbatim).
- Local loopback endpoints (`http://localhost` and `http://127.0.0.1`, e.g., Ollama or a local proxy) are allowed over HTTP and do not require an API key. All remote endpoints require HTTPS.
- **Custom headers** *(supported on OpenCode Go and all Custom API protocols)* are sent on diagnosis, connection test, and model list requests.
  - **Precedence**: When an API key is provided, it takes precedence over a custom header with the same auth header name. When the API key is left blank, you can authenticate using a custom `Authorization`, `x-api-key`, or `x-goog-api-key` header. On the Anthropic protocol, `anthropic-version` (`2023-06-01`) and `anthropic-dangerous-direct-browser-access` (`true`) are always set.
  - **Reserved headers**: Browser-controlled headers (`Content-Type`, `Content-Length`, `Host`, `Cookie`, `Connection`, `Origin`, `Referer`, `Proxy-*`, `Sec-*`, `Access-Control-*`, etc.) cannot be customized (see `src/providers/headers.ts`).

### Model List Fetching

All OpenAI, Anthropic, and Gemini presets and custom protocols support automatic model list fetching (Hosted diagnosis has no model list). Opening Settings, switching providers/protocols, editing your API key, headers, or Base URL, or clicking **Test connection** / **Save** automatically populates the model dropdown next to the model field without overwriting your typed model, prompting for host access, or showing errors. You can always type any model ID directly.

If you change the Base URL to a different origin (scheme, host, or port), previously entered API keys and custom headers are not automatically sent to the new origin until you re-enter them or explicitly click **Refresh models**, **Test connection**, or **Save**. Clicking **Refresh models** requests host permission when needed and reports any failure reason.

## Shield Icon States & Scoring

### Shield States

| Shield | Meaning |
|---|---|
| Grey outline | Not diagnosed — click to diagnose |
| Dashed outline with dots | Diagnosing |
| Green `✓` | Human |
| Amber `?` | Suspected AI |
| Red solid `!` | AI |
| Red solid `×` | Blocklist |
| Grey `★` | Whitelist |
| Grey slash | Manual diagnosis failed (click to retry); opens Settings if no API key is configured |

Automatic scan failures are not shown on every post; they are surfaced once in the toolbar Popup (three consecutive failed batches pause auto-scan for a 30-second cooldown). Provider error details (for example, `HTTP 402 · Insufficient balance`) have API keys, custom header values, and credential-like tokens redacted and are truncated to 180 characters before display.

### Scoring Scale

Each diagnosed post receives an integer score from `0` to `100` representing the likelihood that the **text was written or rewritten by AI (an LLM)**—unrelated to whether the content is factual, accurate, or useful:

- **`0–34`** — Human
- **`35–64`** — Suspected AI
- **`65–100`** — AI

The active threshold defaults to `65` and can be adjusted between `50` and `95`: posts with `score >= threshold` are classified as AI, `35 <= score < threshold` as Suspected AI, and `< 35` as Human. See [docs/DETECTION_RUBRIC.md](docs/DETECTION_RUBRIC.md) for the full rubric, signal taxonomy, false-positive guards, and system prompt.

## Privacy & Permissions

- **BYOK & direct requests**: All classification requests go directly from the extension's background service worker to your configured provider endpoint. This project operates no backend service and collects no telemetry or analytics.
- **Local credential isolation**: API keys and custom headers are stored exclusively in `chrome.storage.local` with access restricted to trusted extension contexts (`TRUSTED_CONTEXTS`), so content scripts injected into X pages cannot read them. Non-local endpoints require HTTPS, and HTTP requests omit cookies and forbid redirects so credentials cannot be forwarded to another origin.
- **Data sent to your provider**: For posts evaluated by Stage 2, the extension sends the post text (truncated to 1,500 characters), author handle and display name, quoted post or parent reply context (truncated to 500 characters), media type, language hint, and weak local hints to your configured provider; the Hosted diagnosis protocol additionally sends the X post ID (`postId`, whereas LLM protocols use batch-local indices). Posts authored by whitelisted or blocklisted accounts are never sent for diagnosis (even manually), though their text can still be included as quoted or parent-reply context when diagnosing another account's post. Cached posts, other Stage 1 local matches, and short posts skipped by Stage 1 are not sent unless manually diagnosed or re-diagnosed.
- **Permissions**:
  - `storage`: Persists settings, account lists, daily stats, and local diagnosis cache.
  - Default host permissions: `x.com` and `twitter.com` (in-page shield and fold/hide rendering), plus `generativelanguage.googleapis.com` (default Gemini preset).
  - Runtime optional host permissions (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`): Requested on demand for any non-default provider domain when you click **Save**, **Test connection**, or **Refresh models**. If denied, the configuration is not saved; if revoked later, requests stop and the Popup displays a host-access error.

## Local Build

Requires **Node.js 22+**.

```bash
npm ci           # or npm install
npm run build    # typecheck + build dist/ + verify manifest references
npm test         # run unit tests
npm run e2e      # optional: run Chromium E2E tests against local mock X & provider servers
```

After running `npm run build`, load the generated `dist/` directory in `chrome://extensions` via **Load unpacked**.

`npm run e2e` runs against a temporary copy of `dist/` with `localhost` access enabled. Because `playwright-core` does not download browsers, it needs an existing Chromium/Chrome binary (such as Chromium or Chrome for Testing, which allows `--load-extension`): on Linux, `scripts/browser.mjs` automatically detects a Playwright-cached Chromium binary, or you can set `CHROMIUM=/path/to/chrome`. To regenerate PNG icons from `assets/icon.svg`, run `node scripts/gen-icons.mjs`.

## Architecture

```text
X page ── content.js ── messages ── background.js ── Model API
          extract / render          Stage 1, cache, stats, batch queue, retries
```

| Directory | Responsibility |
|---|---|
| `src/content` | Post extraction, virtualized DOM recycling, shield / fold bar / details popover |
| `src/engine` | Pure Stage 1 local rules, heuristics, and priority pipeline |
| `src/background` | Single state writer: LRU cache, repeat-account stats, daily stats, batch queue, retries, cooldown |
| `src/providers` | `DiagnosisProvider` interface and OpenAI, Anthropic, Gemini, and Hosted diagnosis adapters |
| `src/pages` | Toolbar Popup and Settings (Options) UI |

- **Adding a provider**: Services speaking an existing protocol only need an entry in `src/providers/meta.ts` (the UI renders from metadata). Adding a new protocol requires implementing `DiagnosisProvider` and registering it in `src/providers/registry.ts`.
- **Hosted diagnosis protocol**: `POST {Base URL}` with `{ version: "0.1", language, model?, posts }`, expecting `{ results: [{ postId, score, verdict, reason, signals }] }`. The extension recomputes `verdict` from `score`.
- **Documentation**: [Detection Rubric & Prompt Spec](docs/DETECTION_RUBRIC.md) · [UI Copy](docs/UI_COPY.md)

## License

MIT License — see [LICENSE](LICENSE).
