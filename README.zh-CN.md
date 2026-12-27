# X AI Shield

[English](README.md) | **简体中文**

一个自带 API Key（BYOK）的 Chrome 扩展（Manifest V3），用于识别 X（`x.com` / `twitter.com`）上由 AI / 大模型撰写或改写的帖子，并在每条推文右上角以一枚小巧的盾牌图标标记状态。

## 核心功能

- **极简盾牌状态**：检测状态仅显示在推文右上角 `...` 菜单旁的盾牌图标上，正文下方不再插入文字徽章，不干扰时间线阅读；自动适配 X 的浅色、暗蓝（Dim）与纯黑主题。
- **悬停与点击交互**：悬停盾牌即可查看 AI 分数与简短理由；点击未诊断帖子的盾牌可立即手动诊断，点击已诊断或名单内帖子的盾牌可打开详情浮层，查看分数、来源、理由、命中信号，并执行快捷操作（**重新诊断**、**屏蔽该账号**、**加入白名单**）。
- **三种处理模式**：
  - **仅标记（Badge）** *（默认）* — 仅通过右上角盾牌标示状态，不遮挡原文。
  - **折叠（Fold）** — 将达到阈值的帖子折叠为单行提示条，显示分数、理由、`@handle`、**展开原文** / **收起** 与 **屏蔽账号**。
  - **隐藏（Hide）** — 在时间线与回复区隐藏达到阈值的帖子（推文详情页 `/status/` 的主推文始终只标记，不折叠或隐藏）。
- **可调阈值与双语界面**：判定阈值默认 `65`，可在 `50–95` 间按步长 `5` 调节；修改阈值后，已缓存的帖子会即时重算判定状态，无需重新调用模型。切换 **理由语言**（`中文` / `English`）会同步切换诊断理由与扩展界面语言。
- **两阶段检测与本地缓存**：先在本地执行零延迟的 Stage 1 管线（白名单、屏蔽列表、7 天 / 3,000 条 LRU 本地缓存、X 原生 AI 披露标签、惯犯账号升级、高确定性本地规则、短文本跳过），仅对需进一步判断的帖子批量调用模型（Stage 2）。
- **惯犯账号自动升级**：在 30 天滑动窗口内统计同一账号命中的不同 AI 帖子数，达到触发次数（默认 `3` 次，可调 `2–10` 次）后，该账号后续帖子将在本地直接标记，不再重复消耗 Token。
- **账号名单管理**：在设置中管理 **白名单**、本地 **屏蔽列表**（仅在扩展本地生效，不调用 X 原生拉黑/静音接口）以及 **惯犯账号**。
- **Popup 快捷面板**：支持一键开关 **启用** 与 **自动扫描**、切换处理模式、调节判定阈值，查看当前模型配置、最近报错详情以及当日去重统计（**今日扫描**、**已拦截**、**缓存命中**）。

## 界面预览

截图为示例数据。

### 时间线标记

<img src="docs/screenshots/timeline.png" alt="时间线上的 X AI Shield 盾牌标记" width="560">

### 诊断详情浮层

<img src="docs/screenshots/timeline-detail.png" alt="推文诊断详情浮层" width="760">

### Popup 快捷面板

<img src="docs/screenshots/popup.png" alt="X AI Shield Popup 快捷面板" width="320">

### 设置页面

<img src="docs/screenshots/options.png" alt="X AI Shield 设置页面" width="640">

## 安装

需要 **Google Chrome 116+**（或支持 Manifest V3 的 Chromium 内核浏览器）。

1. 前往 [GitHub Releases](https://github.com/wiseria-ai-labs/x-ai-shield/releases) 下载 `x-ai-shield-v0.2.0.zip`（或按下方说明[从源码构建](#本地构建)）。
2. 将压缩包解压到本地固定目录。
3. 打开 `chrome://extensions`，开启右上角的 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择解压后的目录（包含 `manifest.json` 的文件夹）。
5. 点击浏览器工具栏中的 X AI Shield 图标进入 **设置**，选择厂商、填写 API Key，可点击 **测试连接** 验证，点击 **保存** 后刷新已打开的 X 页面。

### 升级

用新版解压后的文件（或新构建的 `dist/`）覆盖原扩展目录，在 `chrome://extensions` 中点击 X AI Shield 的 **重新加载**，再刷新已打开的 X 页面。仅重启浏览器时，Chrome 可能仍继续运行旧版后台脚本。

从 `v0.1.x` 升级时，已有配置会自动迁移，原有地址、API Key、模型、自定义请求头与当前启用的接口全部保留：
- `Gemini` → **预设厂商 · Gemini**
- `OpenAI 兼容` → **自定义 API · OpenAI**
- `自定义 API` → **自定义 API · 托管诊断**

从 `v0.1.1` 或更早版本升级时，保存的旧默认阈值（`75`）会自动更新为 `65`（其他自定义值保持不变），旧版诊断缓存会自动清除，帖子将按新标尺重新诊断。

## 支持的服务商与配置

### 预设厂商

| 厂商 | 协议 | 默认 Base URL | 默认模型 |
|---|---|---|---|
| OpenCode Go | OpenAI | `https://opencode.ai/inference/go/openai/v1` | `deepseek-v4.1-flash-fast` |
| OpenAI | OpenAI | `https://api.openai.com/v1` | `gpt-4.1-mini` |
| Gemini *（默认）* | Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` |
| Anthropic | Anthropic | `https://api.anthropic.com` | `claude-haiku-4-5` |
| DeepSeek | OpenAI | `https://api.deepseek.com/v1` | `deepseek-chat` |
| xAI | OpenAI | `https://api.x.ai/v1` | `grok-3-mini` |
| OpenRouter | OpenAI | `https://openrouter.ai/api/v1` | `deepseek/deepseek-v4.1-flash` |

选择预设厂商后会自动填好默认 Base URL 和模型，两者均可按需修改；如果服务商后续调整或下线默认模型，可随时刷新模型列表或直接输入其他模型名。每个厂商的配置独立保存，点击 **保存** 后启用当前选中的一项。

**OpenCode Go** 在从未保存过时，会在 **自定义请求头** 中预填一条自动生成的 `x-opencode-session` 请求头，可按需查看、修改或移除；移除并保存后不会再次生成。

### 自定义 API

| 接口协议 | 支持的 Base URL 形式 | 诊断请求 | 密钥请求头 |
|---|---|---|---|
| OpenAI *（Chat Completions 兼容）* | 域名、`…/v1` 或完整的 `…/chat/completions` | `POST …/chat/completions` | `Authorization: Bearer` |
| Anthropic *（Messages 兼容）* | 域名、`…/v1` 或完整的 `…/v1/messages` | `POST …/v1/messages` | `x-api-key` |
| Gemini *（`generateContent` 兼容）* | 域名或含版本的地址（如 `…/v1beta`） | `POST …/models/{model}:generateContent` | `x-goog-api-key` |
| 托管诊断 | 完整接口地址 | `POST {Base URL}`（见[架构](#架构)） | `Authorization: Bearer` |

- 每种协议各有一份独立配置，切换协议不会互相覆盖。Base URL 中的查询参数（如 `?api-version=...`）会保留在每个请求中（托管诊断会直接原样 `POST` 到 Base URL）。
- 本机回环地址（`http://localhost`、`http://127.0.0.1`，如 Ollama 或本地代理）允许使用 HTTP 且不强制要求填写 API Key；其余远程接口必须使用 HTTPS。
- **自定义请求头** *（OpenCode Go 及所有自定义 API 协议均支持）* 会随诊断、测试连接和模型列表请求一并发送。
  - **优先级**：填写了 API Key 时，优先使用该 API Key，忽略同名的自定义鉴权请求头；API Key 留空时，可通过自定义的 `Authorization`、`x-api-key` 或 `x-goog-api-key` 请求头鉴权。Anthropic 协议固定附带 `anthropic-version`（`2023-06-01`）与 `anthropic-dangerous-direct-browser-access`（`true`）。
  - **不可自定义**：`Content-Type`、`Content-Length`、`Host`、`Cookie`、`Connection`、`Origin`、`Referer`、`Proxy-*`、`Sec-*`、`Access-Control-*` 等由浏览器控制的请求头（完整列表见 `src/providers/headers.ts`）。

### 模型列表获取

所有 OpenAI、Anthropic、Gemini 预设厂商与自定义协议均支持自动读取模型列表（托管诊断没有模型列表）。打开设置、切换厂商或协议、修改 API Key / 请求头 / Base URL，以及测试连接或保存之后，扩展会自动拉取可用模型并填充到模型输入框旁的下拉列表中，同时仍可直接手动输入模型名。自动拉取不会覆盖已填模型，不会弹出授权弹窗，失败时也不打扰。

当 Base URL 切换到不同来源（协议、域名或端口变化）后，原有 API Key 与自定义请求头不会自动发往新地址，需重新填写，或主动点击 **刷新模型**、**测试连接**、**保存**。点击 **刷新模型** 会在需要时申请域名权限，并在失败时显示原因。

## 盾牌状态与判定标准

### 盾牌图标状态

| 盾牌 | 含义 |
|---|---|
| 灰色空心 | 未诊断，点击发起诊断 |
| 虚线与圆点 | 诊断中 |
| 绿色 `✓` | 真人 |
| 琥珀色 `?` | 疑似 AI |
| 红色实心 `!` | AI |
| 红色实心 `×` | 屏蔽列表 |
| 灰色 `★` | 白名单 |
| 灰色斜线 | 手动诊断失败（点击重试）；未配置 API Key 时点击打开设置 |

自动扫描的失败不会逐条显示在推文上，而是汇总展示在 Popup 顶部（连续 3 批失败将暂停自动扫描并进入 30 秒冷却）。接口返回的错误详情（例如 `HTTP 402 · Insufficient balance`）在显示前会自动遮盖 API Key、自定义请求头的值及疑似凭据，并截断至 180 字。

### 评分标尺

每条被诊断的推文都会得到一个 `0–100` 的整数分数，代表**文字由 AI（大模型）撰写或改写的可能性**，与内容本身是否属实、是否有用无关：

- **`0–34`** — 真人
- **`35–64`** — 疑似 AI
- **`65–100`** — AI

判定阈值默认 `65`，可在 `50–95` 间调整：`score >= 阈值` 判定为 AI，`35 <= score < 阈值` 为疑似 AI，`< 35` 为真人。完整评分细则、信号分类、误判防护规则与 System Prompt 见 [docs/DETECTION_RUBRIC.md](docs/DETECTION_RUBRIC.md)。

## 隐私与权限

- **BYOK 与直连请求**：所有模型诊断请求均由扩展后台 Service Worker 直接发往用户自行配置的模型接口。本项目不运营任何后端服务器，不收集任何遥测、统计或使用分析数据。
- **凭据本地隔离**：API Key 与自定义请求头仅保存在本地 `chrome.storage.local`，并限制为仅受信任扩展上下文可读（`TRUSTED_CONTEXTS`），注入 X 页面的内容脚本无法读取。非本机接口强制 HTTPS，请求禁用 Cookie 并禁止自动重定向，防止凭据跨源泄露。
- **发送给模型服务商的数据**：进入 Stage 2 诊断的推文，会向你配置的服务商发送推文正文（截断至 1,500 字符）、作者用户名与昵称、引用推文或父推文上下文（截断至 500 字符）、媒体类型、语言提示以及弱本地线索；托管诊断协议还会附带推文的真实 `postId`（大模型协议仅使用批内序号）。白名单与屏蔽列表账号发布的帖子永远不会发送诊断（即使手动操作也不发送），但当其他账号引用或回复这些账号的帖子时，对应文本仍可能作为引用或父推文上下文一并发送。已缓存帖子、其他 Stage 1 本地命中项以及 Stage 1 跳过的短帖不会自动发送，仅在手动诊断或重新诊断时才会发送。
- **扩展权限说明**：
  - `storage`：保存设置、账号名单、每日统计与本地诊断缓存。
  - 默认域名权限：`x.com`、`twitter.com`（用于页内标记与折叠/隐藏），以及 `generativelanguage.googleapis.com`（默认 Gemini 预设接口）。
  - 运行时按需域名权限（`https://*/*`、`http://localhost/*`、`http://127.0.0.1/*`）：使用非默认域名时，仅在点击 **保存**、**测试连接** 或 **刷新模型** 时单独申请该域名授权；拒绝授权则不保存，事后撤销授权将停止发送请求并在 Popup 提示未授权。

## 本地构建

需要 **Node.js 22+**。

```bash
npm ci           # 或 npm install
npm run build    # 类型检查 + 构建 dist/ + 校验 manifest 引用
npm test         # 运行单元测试
npm run e2e      # 可选：在 Chromium 中针对本地模拟的 X 页面与模型接口运行端到端测试
```

构建完成后，在 `chrome://extensions` 中点击 **加载已解压的扩展程序** 并选择生成的 `dist/` 目录即可。

`npm run e2e` 会加载 `dist/` 的临时副本（仅额外授予 `localhost` 权限）。由于 `playwright-core` 不会自动下载浏览器，运行前需要本机已有可用的 Chromium/Chrome 可执行文件（如 Chromium 或 Chrome for Testing，需支持 `--load-extension`）：在 Linux 上，`scripts/browser.mjs` 会自动检测 Playwright 缓存中的 Chromium，也可通过 `CHROMIUM=/path/to/chrome` 指定路径。如需从 `assets/icon.svg` 重新生成 PNG 图标，可运行 `node scripts/gen-icons.mjs`。

## 架构

```text
X 页面 ── content.js ── 消息 ── background.js ── 模型接口
          提取 / 渲染           Stage 1、缓存、统计、批量队列、重试
```

| 目录 | 职责 |
|---|---|
| `src/content` | 推文提取、虚拟列表 DOM 复用处理、盾牌 / 折叠条 / 详情浮层渲染 |
| `src/engine` | 纯函数 Stage 1 本地规则、启发式与优先级管线 |
| `src/background` | 唯一的状态写入方：LRU 缓存、惯犯统计、每日计数、批量队列、重试与冷却 |
| `src/providers` | `DiagnosisProvider` 接口与 OpenAI、Anthropic、Gemini、托管诊断四种协议适配器 |
| `src/pages` | Popup 弹窗与 Options 设置页面 |

- **扩展新服务商**：使用已有协议的服务只需在 `src/providers/meta.ts` 新增一条配置描述（设置页与弹窗 UI 由元数据自动生成）；新增协议则需实现 `DiagnosisProvider` 并在 `src/providers/registry.ts` 注册。
- **托管诊断协议**：`POST {Base URL}`，请求体 `{ version: "0.1", language, model?, posts }`，响应体 `{ results: [{ postId, score, verdict, reason, signals }] }`，扩展会根据 `score` 重新归一化 `verdict`。
- **延伸文档**：[检测标尺与提示词规范](docs/DETECTION_RUBRIC.md) · [UI 文案表](docs/UI_COPY.md)

## 开源协议

采用 MIT 协议开源，详见 [LICENSE](LICENSE)。
