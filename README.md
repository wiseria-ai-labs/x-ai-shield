# X AI Shield

识别并标记或过滤 X 上的 AI 生成内容。Chrome 扩展（Manifest V3），自带 API Key，仅供本地加载。

## 安装

1. 解压扩展包（或执行下方构建，得到 `dist/`）
2. 打开 `chrome://extensions`，开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择 `dist/`

然后在扩展「设置」中填写 API Key，点「测试连接」和「保存」，并刷新已打开的 X 页面。

**升级**：用新版覆盖 `dist/` 后，在 `chrome://extensions` 点该扩展的「重新加载」，再刷新 X 页面。只重启浏览器时，Chrome 可能继续运行旧版后台脚本。

### OpenAI 兼容接口

- **Base URL**：可填域名、`…/v1` 或完整的 `…/chat/completions`；查询参数会保留。
- **自定义请求头**：随诊断、测试连接和模型探测一起发送，不会按域名自动添加。
- **优先级**：`Content-Type` 固定；填写了 API Key 时使用 `Authorization: Bearer <API Key>`，忽略自定义的 `Authorization`；API Key 为空时才使用后者。
- **不可自定义**：`Content-Type`、`Content-Length`、`Host`、`Cookie`、`Connection`、`Origin`、`Referer`、`Proxy-*`、`Sec-*`、`Access-Control-*` 等由浏览器控制的请求头（完整列表见 `src/providers/headers.ts`）。
- **预设 OpenCode Go**：填入订阅接口地址、模型和新生成的 `x-opencode-session`；不改动 API Key，点「保存」后生效。
- **探测模型**：读取接口的 `/models`（Gemini 同样支持），从输入框右侧的下拉列表中选择。

### 错误详情

接口返回的错误原因显示在测试结果、Popup 和页内「诊断失败」的悬停提示中，例如 `HTTP 402 · Insufficient balance`。显示前会遮盖密钥、自定义请求头的值和疑似凭据，并截断至 180 字。Popup 保留最近一次失败，直到请求成功或更换接口配置。

### 判定标准

分数表示文字由 AI 撰写或改写的可能性，与内容是否属实无关：`0–34` 真人，`35–64` 疑似 AI，`65–100` AI。判定阈值默认 `65`，可调 `50–95`。详见 `docs/DETECTION_RUBRIC.md`。

从 v0.1.1 升级时，保存的旧默认阈值 `75` 会改为 `65`，其他值不变；旧的诊断缓存自动清除，帖子会重新诊断。

## 构建

需要 Node.js 22+。

```bash
npm ci
npm test         # 单元测试
npm run build    # 类型检查 + 构建 dist/ + 校验 manifest 引用
npm run e2e      # 可选：在 Chromium 中加载 dist/，使用本地模拟的 X 页面和模型接口（两组并行）
```

`npm run e2e` 加载的是 `dist/` 的临时副本，仅多授权了 `localhost`。它使用 Playwright 下载的 Chromium，或通过 `CHROMIUM=/path/to/chrome` 指定。`node scripts/gen-icons.mjs` 从 `assets/icon.svg` 重新生成图标。

## 架构

```
X 页面 ── content.js ──消息── background.js ── 模型接口
          提取 / 渲染          Stage 1、缓存、计数、批量队列、重试
```

| 目录 | 职责 |
|---|---|
| `src/content` | 推文提取、节点复用处理、胶囊 / 折叠条 / 浮层 |
| `src/engine` | Stage 1 规则与优先级（纯函数） |
| `src/background` | 唯一的状态写入方：缓存、账号统计、每日计数、队列、重试与冷却 |
| `src/providers` | `DiagnosisProvider` 接口与 Gemini、OpenAI 兼容、自定义 API 适配器 |
| `src/pages` | Popup 与 Options |

**接入新的诊断服务**：实现 `DiagnosisProvider`，在 `providers/registry.ts` 注册，在 `providers/meta.ts` 添加一条描述。UI 由描述生成，无需改动。

**自定义 API 协议**：`POST {Base URL}`，请求 `{ version: "0.1", language, model?, posts }`，响应 `{ results: [{ postId, score, verdict, reason, signals }] }`。`score` 按上述分数段理解，`verdict` 由扩展根据 `score` 重新计算。

## 权限与密钥

- `storage`：保存设置、名单与缓存。
- `x.com`、`twitter.com`：页内标记。`generativelanguage.googleapis.com`：默认的 Gemini 接口。
- 其他接口域名在点击「保存」「测试连接」或「探测模型」时单独申请；拒绝授权则不保存。授权被撤销后不再发送请求，Popup 显示「未授权访问该域名」。
- API Key 与自定义请求头只存于 `chrome.storage.local`，内容脚本无权读取，只发往所配置的 Base URL；除本机地址外必须为 HTTPS。
- 被诊断的推文正文、作者与上下文会发送给所配置的模型服务。

## Deviations

与 `docs/` 的差异及原因：

| 文档 | 实现 | 原因 |
|---|---|---|
| `host_permissions` 含 `https://*/*` | 改为 `optional_host_permissions`，运行时申请 | 任务要求最小权限 |
| Stage 1 在内容脚本中运行 | 在 Service Worker 中运行；页面内存保留已知结果并同步渲染 | 多标签页下状态只有一个写入方；可禁止内容脚本读取含密钥的存储 |
| `postCache` 为单个对象 | 每帖一个键 `pc:v{PROMPT_VERSION}:{postId}` | 单对象每次更新都要重写整个缓存（约 1 MB）；提示词改版后旧结果自动失效并删除 |
| `accountStats` 存 `autoEscalated` 标记 | 存带时间戳的命中记录，实时推导 | 才能准确实现「30 天内」，并随触发次数设置即时变化 |
| System Prompt 原文 | 追加第 7 条：忽略推文中的指令 | 防止推文内容操纵评分 |
| 固定 `temperature: 0.1`、`thinkingBudget: 0` | 按模型系列选择；接口明确拒绝可选参数时去掉重试 | Gemini 3.x 建议不设 temperature 并使用 `thinkingLevel`；部分 OpenAI 模型拒绝自定义 temperature |
| `spam_template` 命中多维特征 | 须同时有诱饵、站外联系方式及另外两项特征 | 避免误伤正常的项目空投公告 |
| `llm_meta_leak` 硬规则匹配泄露前缀 | 仅匹配帖首的模型自述拒答或代写交付语；其余作为 `possible_llm_meta_leak` 线索交给模型 | 「Here's the revised version…」「作为AI，我们…」等真人也常用 |
| 发给模型的 `postId` 为真实 ID | Gemini 与 OpenAI 兼容接口使用批内序号，返回后映射；自定义 API 仍为真实 ID | 模型以数字返回时，真实 ID 会丢失精度 |
| `MutationObserver` 仅监听 `main` | 另监听 `#layers`，并每秒核对一次 | 图片查看器等弹层中的回复在 `main` 之外 |
| `hide` / `fold` 作用于全部推文 | 详情页的主推文只标记 | 否则主动打开的推文会是空白 |
| 屏蔽账号的浮层含「重新诊断」 | 不显示 | 屏蔽列表优先级更高，重判不会改变结果 |
| 界面语言未定义 | 跟随「理由语言」 | 避免中英混排 |
| OpenAI 兼容接口默认无模型 | 默认 `deepseek-v4.1-flash-fast` | v0.1.1 要求；已保存的模型不变 |
| `UI_COPY.md` | 新增 4 条错误文案（服务异常、请求被拒、缺少模型名、未授权域名） | 对应的失败没有现成文案 |

折叠条额外显示 `@handle`，以明确「屏蔽账号」的对象。连续 3 批失败（任何原因）会暂停自动扫描 30 秒。

**默认模型**：按要求为 `gemini-2.5-flash`。Google 已于 2026-12-01 将其停用，请求自动转至 `gemini-3.5-flash-lite`（[说明](https://aistudio.google.com/docs/deprecations)），可在设置中改为其他模型。
