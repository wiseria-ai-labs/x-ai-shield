# X AI Shield v0.1.0 (MVP) 产品需求规格说明书

> **版本**：v0.1.0 (MVP)  
> **形态**：Chrome Extension Manifest V3（TypeScript + Vite 构建至 `dist/`）  
> **分发方式**：通过 GitHub Release 分发，本地加载（Sideload，`chrome://extensions` 加载 `dist/`），**不发布**至 Chrome Web Store  
> **核心定位**：面向中英双语 X（x.com / twitter.com）重度用户的个人 AI 生成内容 / AI Slop 实时诊断与过滤扩展；BYOK（自带 API Key）优先，诊断引擎采用可插拔接口层，为后续接入自建托管 API 留出零 UI 改动升级路径。

> **v0.2.0 变更**（优先于下文的旧描述，详见 `README.md`）：
> - 正文下方的诊断胶囊已移除；判定、诊断中、失败与名单状态统一显示在推文右上角的盾牌上，点击盾牌打开 Popover。折叠条与隐藏行为不变。
> - Provider 分为「预设厂商」（OpenCode Go、OpenAI、Gemini、Anthropic、DeepSeek、xAI、OpenRouter）与「自定义 API」（OpenAI、Anthropic、Gemini、托管诊断四种协议）；模型列表自动读取。
> - `settings.providers` 以 `src/providers/meta.ts` 中的 id 为键，并新增 `settings.providersVersion`。
> - 域名权限改为最小默认集：`host_permissions` 仅包含 `x.com`、`twitter.com` 与默认 `generativelanguage.googleapis.com`；`https://*/*`、`http://localhost/*`、`http://127.0.0.1/*` 移至 `optional_host_permissions` 按需申请。

---

## 1. 产品目标与核心原则

1. **默认「仅标记（Badge）」优先支持体感调优**：默认以不遮挡原帖的 inline 诊断胶囊（Badge）展示 AI 判定、置信分与一句话理由，方便用户在真实刷 X 场景下直观评估准确率（体感评测），同时保留「折叠」与「隐藏」两种过滤模式。
2. **两阶段混合检测，兼顾速度与 Token 成本**：本地零延迟规则/缓存/名单优先拦截，仅对真正进入视口且具备实质文本的帖子发起批量 LLM 诊断。
3. **中英双语 AI Slop 深度适配**：同时覆盖中文 X 常见 AI 味（总分总空话、洗稿搬运、矩阵互评）与英文 X 常见 AI 味（Thread-boi 模版、"It's not X, it's Y"、蹭流回复机器人）。
4. **UI 极简克制**：Popup、Options 与页内胶囊均保持紧凑、清爽、低噪音，**禁止大段说明性文字、新手引导墙或混杂字号的解释段落**。
5. **接口与 UI 解耦**：所有远程诊断请求收敛在 Background Service Worker 中的 `DiagnosisProvider` 接口层，未来接入托管服务只需新增/配置 Adapter，无需改动内容脚本或 UI。

---

## 2. 关键决策清单（Decisions）

以下决策用于消除 MVP 实现中的歧义；实现与验收均以此为准：

| # | 议题 | 确认决策 | 依据 |
|---|---|---|---|
| D1 | **默认处理模式** | **`badge`（仅标记）**（覆盖早期默认折叠方案） | 便于用户边刷推边做准确率体感评测；保留 `fold` / `hide` 一键切换 |
| D2 | **「已拦截」在 `badge` 模式的统计口径** | 统计当日去重后 **最终得分 `score >= threshold`（默认 `65`）的帖子数**（全模式口径统一） | 在 `badge` / `fold` / `hide` 间切换时统计口径保持一致，代表“命中 AI 阈值” |
| D3 | **得分、Verdict 与阈值联动** | LLM 按固定标尺输出 `score`（0–100）；前端按当前 `threshold`（默认 `65`）动态映射有效状态：`score >= threshold` 为 `ai`，`uncertainFloor <= score < threshold` 为 `uncertain`（`uncertainFloor = 35`），其余为 `human` | 拖动阈值滑块时，缓存帖子即时重算展示状态，无需重新调用 LLM |
| D4 | **三种判定在各模式下的页内呈现** | **`badge` 模式**：`ai` 显示红/珊瑚色胶囊（`AI {score}% · {reason}`）；`uncertain` 显示琥珀色胶囊（`疑似 AI {score}% · {reason}`）；`human` 显示极简低对比微胶囊（仅 `真人 · AI {score}%`，不展开理由，点击可见详情）。**`fold`/`hide` 模式**：仅 `ai` 触发折叠/隐藏，`uncertain` 显示琥珀色胶囊，`human` 完全不渲染胶囊 | 兼顾 `badge` 模式的体感覆盖可见性与 `fold`/`hide` 模式的极简干净；统一标明 `AI {score}%` 避免“真人 14%”产生正反概率歧义 |
| D5 | **胶囊挂载位置与防抖动（Zero CLS）** | 诊断胶囊挂载在 **`[data-testid="tweetText"]` 正下方**（无文本节点时挂载在底部互动栏 `[role="group"]` 上方） | 异步 LLM 返回后不会导致正在阅读的正文向下跳动，且拥有完整卡片宽度显示一行短理由 |
| D6 | **手动诊断触发入口** | 在每条推文右上角菜单（`...` 旁）注入一枚极简低对比度盾牌图标按钮（hover 显现完整对比度）；点击未诊断/被跳过的帖子立即单条诊断，点击已诊断帖子打开详情 Popover | 不依赖自动扫描开关，即使 `autoScan = false` 或短文本被自动跳过，仍可随时手动诊断 |
| D7 | **诊断理由默认语言** | 默认 **`zh`（中文）**，可在 Options 切换为 `en`；单行硬限中文 `<= 24` 字 / 英文 `<= 60` 字符 | 贴合中文用户浏览习惯，同时保证胶囊单行不折行 |
| D8 | **惯犯账号自动升级阈值 `N`** | 同一非白名单账号在 **30 天内** 累计命中 **`N = 3` 条不同 `postId`** 的高置信 AI 帖（`score >= threshold`，不含手动屏蔽/自动升级自身命中），自动标记为 `autoEscalated`；后续帖子在 Stage 1 直接返回 `score: 90, verdict: 'ai', source: 'repeat_offender'`（`N` 可在 Options 调整，范围 `2–10`，开关默认开启） | 避免对批量起号/AI 营销号重复消耗 Token；用户可随时点「重新诊断」或「加入白名单」覆盖 |
| D9 | **缓存 TTL 与 LRU 上限** | **帖子缓存 `postCache`**：TTL **7 天**，LRU 上限 **3,000 条**；**账号画像缓存 `accountStats`**：TTL **30 天**，LRU 上限 **1,000 个账号**；均存于 `chrome.storage.local` | 3,000 条约占用 0.8–1.2 MB，远低于 MV3 `chrome.storage.local` 10 MB 限额且读取高效 |
| D10 | **批量请求与并发策略** | 视口内待检队列攒满 **6 条**（上限 **8 条**）或首条入队满 **400 ms** 即触发一次批量请求；全局最大并发 **2** 个在途批次；同 `postId` 并发去重；手动诊断插队至队列头部立即发出 | 在延迟、吞吐与限流风险之间取得平衡 |
| D11 | **短文本 / 非文本跳过规则** | 剔除 URL、开头回复 `@handle`、Emoji 与空白符后，若 **CJK 字符 `< 14` 且非 CJK 字母数字 `< 30`**，跳过 Stage 2（除非触发 Stage 1 硬规则或用户点击「手动诊断」） | 避免对“确实”“哈哈”“gm”等短帖及纯图/纯视频帖浪费 Token 与误报 |
| D12 | **「屏蔽该账号」的作用范围** | 仅写入扩展本地 AI 屏蔽列表（`accountBlocklist`），按当前模式标记/折叠/隐藏该账号推文且不再调 LLM；**不调用** X 平台原生 Block/Mute 接口 | 避免依赖脆弱的 X 私有接口或触发账号风控 |
| D13 | **X 原生标签区分处理** | X 原生 **AI 生成/合成内容披露标签** 视为 Stage 1 直接命中（`score: 98, verdict: 'ai', source: 'native_label'`）；X **「自动账号 / Automated」** 标签仅作为 `localHints` 传入 Stage 2，不直接一刀切判 AI | 避免误杀地震播报、状态监控等有价值的官方自动账号 |
| D14 | **默认 LLM Provider 与模型** | 默认 **`gemini`**，默认模型 **`gemini-2.5-flash`**，默认 Base URL `https://generativelanguage.googleapis.com/v1beta`（支持自定义 Base URL 便于代理中转）；未填 API Key 时 Stage 1 照常生效，Stage 2 静默跳过并在 Popup 提示 | 兼顾速度、成本、原生 JSON Schema 稳定性及国内网络环境 |

---

## 3. 功能需求详述

### 3.1 支持站点与页面范围

- **目标域名**：`https://x.com/*`、`https://twitter.com/*`
- **支持视图**：
  1. Home 时间线（For you / Following）
  2. 个人主页（Posts / Replies / Highlights）
  3. 推文详情页与回复串（`/*/status/*`）
- **SPA 导航与虚拟列表兼容**：
  - 监听 X SPA 路由变化与 DOM 复用，为已绑定 `<article data-testid="tweet">` 记录 `data-xas-post-id`；当 X 虚拟列表回收节点渲染新 `postId` 时，自动清理旧 UI 并按新 `postId` 重新挂载。
  - **引用推文（Quote Tweet）**：主诊断文本为外层引用者的发言，被引用的内层文本作为 `quotedText`（截断至 500 字符）供上下文参考，禁止将被引用者的 AI 味归咎于外层人类评论者。
  - **转推（Repost / RT）**：提取原推文的 `postId`、原作者 `handle` 与正文，确保同一条原推被多人转发时直接命中缓存。

### 3.2 两阶段混合检测引擎

#### Stage 1：本地零延迟管线（Content Script + Local Storage）

按以下严格优先级顺序执行，任一阶段命中即终止并渲染结果（不消耗 LLM Token）：

1. **账号白名单（`accountWhitelist`）**
   - 规范化 `handle`（去 `@`、转小写）匹配白名单 -> 立即放行（`source: 'whitelist'`），不渲染胶囊、不折叠/隐藏、不发 LLM、不计入 `今日扫描`。
2. **账号屏蔽列表（`accountBlocklist`）**
   - 匹配本地屏蔽列表 -> 立即返回 `{ score: 100, verdict: 'ai', source: 'blocklist', signals: ['user_blocklist'] }`，应用当前展示模式。
3. **帖子本地缓存（`postCache`）**
   - 按 `postId` 查询未过期（7 天内）缓存；命中则刷新 `lastAccessedAt`，更新 `缓存命中` 计数，并按当前 `threshold` 计算有效 verdict 后渲染。
   - 若为「重新诊断」触发，则跳过缓存读取并在新结果返回后覆盖缓存。
4. **X 原生 AI 内容标签检测**
   - 识别推文 DOM 中 X 官方 AI/合成内容标注（如 `AI-generated` / 合成媒体披露标签等）-> 立即返回 `{ score: 98, verdict: 'ai', source: 'native_label', signals: ['native_ai_label'] }` 并写入 `postCache` 与账号计数。
   - 若仅检测到 X 账号级 `Automated` / `自动账号` 标签 -> 追加 `localHints.push('x_automated_account')`，继续后续流程。
5. **惯犯账号自动升级（`accountStats`）**
   - 若开启「惯犯自动升级」且该账号 `autoEscalated === true`（30 天内已累计 `>= N` 条不同高置信 AI 帖）-> 立即返回 `{ score: 90, verdict: 'ai', source: 'repeat_offender', signals: ['repeat_offender'] }`。
6. **快速本地启发式预过滤**
   - **硬规则（高精准直接命中）**：仅匹配确定性极高的模型泄露话术（如 `As an AI language model`、`作为一个人工智能`、`Sure! Here's a tweet`、`当然，以下是一条`、`Here is a rewritten`）或典型机器人垃圾引流模板（多维垃圾特征同时出现）-> 立即返回 `{ score: 96, verdict: 'ai', source: 'heuristic', signals: ['llm_meta_leak' | 'spam_template'] }` 并写入缓存。
   - **软线索（仅作为辅助 Hint）**：如过度工整的 Emoji 编号列表（`>= 4` 行同类 emoji 开头）、极端话题标签堆砌（`>= 5` 个 `#tag`）等，不直接判 AI，写入 `localHints[]` 随请求传给 Stage 2。
7. **短文本 / 非文本过滤（省 Token）**
   - 清洗正文（去除 `https?://\S+`、开头回复 `@handle`、Emoji 与空白符）后，若 CJK 字符 `< 14` 且非 CJK 字母数字 `< 30` -> 标记为 `skipped_short`，不入 Stage 2 队列，不渲染胶囊，保留右上角盾牌按钮供手动诊断。

#### Stage 2：BYOK LLM 批量分类器（Background Service Worker）

1. **核心接口契约（`DiagnosisProvider`）**

```ts
export interface PostInput {
  postId: string;
  authorHandle: string;
  authorDisplayName?: string;
  text: string;               // 截断至最多 1500 字符
  quotedText?: string;        // 可选，截断至最多 500 字符
  isReply: boolean;
  replyToText?: string;       // 回复串中的父推文摘要，截断至最多 500 字符
  hasMedia: boolean;
  mediaType?: 'image' | 'video' | 'card' | 'none';
  langHint?: string;          // X DOM lang 属性（如 zh / en / ja）
  localHints?: string[];      // 如 ['x_automated_account', 'emoji_list_template']
}

export type DiagnosisVerdict = 'human' | 'uncertain' | 'ai';

export interface DiagnosisResult {
  postId: string;
  score: number;              // 0-100 整数
  verdict: DiagnosisVerdict;  // 'human' | 'uncertain' | 'ai'
  reason: string;             // 单行短诊断理由（zh <= 24字 / en <= 60字符）
  signals: string[];          // 0-4 个标准信号码，见 DETECTION_RUBRIC.md
}

export interface DiagnoseOptions {
  language: 'zh' | 'en';
  signal?: AbortSignal;
}

export interface ProviderHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface DiagnosisProvider {
  readonly id: 'gemini' | 'openai_compatible' | 'custom_api';
  diagnoseBatch(posts: PostInput[], options?: DiagnoseOptions): Promise<DiagnosisResult[]>;
  testConnection(): Promise<ProviderHealthCheckResult>;
}
```

2. **三个标准 Adapter 实现**

| Adapter | ID | 端点与协议 | 默认配置 | 结构化输出保障 |
|---|---|---|---|---|
| **Gemini API** | `gemini` | `POST {baseUrl}/models/{model}:generateContent`，鉴权走请求头 `x-goog-api-key` | `baseUrl`: `https://generativelanguage.googleapis.com/v1beta`<br>`model`: `gemini-2.5-flash` | `generationConfig.responseMimeType = "application/json"` + `responseSchema`（见 `DETECTION_RUBRIC.md`），`temperature: 0.1` |
| **OpenAI 兼容 API** | `openai_compatible` | `POST {baseUrl}/chat/completions`，鉴权 `Authorization: Bearer {apiKey}` | `baseUrl`: `https://api.openai.com/v1`<br>`model`: 用户必填（placeholder `gpt-4o-mini`） | `response_format: { type: "json_object" }` + 严格 System Prompt Schema 约束，`temperature: 0.1`；兼容 OpenAI / DeepSeek / OpenRouter / Groq / 本地 Ollama 等中转服务 |
| **Custom / Hosted API** | `custom_api` | `POST {baseUrl}`，可选 `Authorization: Bearer {apiKey}` | `baseUrl`: 用户必填完整诊断接口 URL<br>`model`: 可选透传 | 请求体 `{ version: "0.1", language, model?, posts: PostInput[] }`，响应体 `{ results: DiagnosisResult[] }`，严格复用同一输出契约 |

3. **Background Service Worker 调度与容错**
   - **纯后台发起网络请求**：所有外部 LLM / API 请求均由 MV3 Service Worker 执行，规避 X 页面 CORS 限制，且不将 API Key 暴露至内容脚本内存。
   - **视口触发 + 批处理**：Content Script 使用 `MutationObserver` + `IntersectionObserver`（`rootMargin: "200px 0px"`）仅收集进入或接近视口的帖子；按 **6 条/批**（最大 8 条）或 **400 ms** 防抖窗口发送至 Background。
   - **去重与并发上限**：Background 维护 `inFlightByPostId` 去重表，同时在途批次上限为 **2**；手动诊断请求优先入队头且不等待 400 ms 攒批。
   - **优雅错误处理与限流退避**：
     - `429 Rate Limit`：指数退避重试（`2s -> 5s`，最多 2 次，优先遵循 `Retry-After`）；持续限流进入 30s 冷却并在 Popup 显示简短状态，不阻断页面浏览。
     - `401 / 403` 鉴权失败：不重试，记录鉴权异常状态并在 Popup 提示，避免持续空转报错。
     - 单批超时 `15s` / 网络异常 / 非法 JSON：最多重试 1 次；支持部分结果容错（若一批 6 条中 5 条合法，保留该 5 条合法结果，仅对缺失 `postId` 标记失败）。
     - API Key 为空：自动扫描时静默跳过 Stage 2；手动诊断时在胶囊处提示「未配置 API Key」。
   - **结果写回与账号升级**：Stage 2 返回后写入 `postCache`，按当日去重更新 `scannedToday` / `flaggedToday`；若 `score >= threshold`，更新 `accountStats` 并在达到 `N` 次时触发 `autoEscalated = true`。

---

### 3.3 页内交互与视觉规范（x.com / twitter.com）

1. **性能与样式隔离**
   - 使用 `MutationObserver` 限定监听主内容区（`main` / `[data-testid="primaryColumn"]`），通过 `requestAnimationFrame` / 微批节流处理新增 DOM，不引入滚动卡顿。
   - 样式采用 Shadow DOM 或全前缀隔离（`xas-*`），自动适配 X 三套主题（**Light / Dim / Lights Out**）。

2. **三种展示模式详细行为**

| 有效判定 | `badge`（仅标记，默认） | `fold`（折叠） | `hide`（隐藏） |
|---|---|---|---|
| **`ai`**（`score >= threshold`） | 原帖保留可见；正文下方显示红/珊瑚色胶囊：`AI {score}% · {reason}` | 折叠正文与媒体为单行紧凑条：`AI {score}% · {reason}` + `展开原文` + `屏蔽账号`（展开后显示 `收起` 与正常胶囊） | 整条推文不可见（通过折叠内容容器隐藏，不直接 `remove()` React 节点以免破坏 X 虚拟滚动） |
| **`uncertain`**（`uncertainFloor <= score < threshold`） | 原帖保留可见；正文下方显示琥珀色胶囊：`疑似 AI {score}% · {reason}` | 同 `badge`（不折叠灰区帖，仅显示琥珀色胶囊） | 同 `badge`（不隐藏灰区帖，仅显示琥珀色胶囊） |
| **`human`**（`score < uncertainFloor`） | 原帖保留可见；正文下方显示极简低对比微胶囊：`真人 · AI {score}%`（无冗长理由，点击可查详情） | 原帖无改动（不显示胶囊） | 原帖无改动（不显示胶囊） |

3. **胶囊点击 Popover（详情与一键操作）**
   - 点击任意胶囊（或折叠条的诊断标签区域）弹出紧凑浮层，点击外部或按 `Esc` 关闭。
   - Popover 仅包含 4 个紧凑区块（无解释性段落）：
     1. **结论头**：判定标签 + 分数（如 `AI 86%`）+ 来源标签（如 `Gemini` / `本地规则` / `原生标签` / `惯犯升级` / `屏蔽列表` / `缓存`）。
     2. **一句话理由**：展示单行诊断结论。
     3. **特征标签（Signals）**：展示 0–4 个短标签 Chip（映射自 `DETECTION_RUBRIC.md`）。
     4. **一键操作栏**：
        - `重新诊断`（跳过缓存与惯犯规则，强制走 Stage 2 重判并刷新 UI）
        - `屏蔽该账号`（加入本地屏蔽列表，当前页该账号全部可见推文即时刷新；若已在列表中则显示 `移出屏蔽列表`）
        - `加入白名单`（加入白名单并清除惯犯标记，当前页该账号全部可见推文即时恢复原样；若已在白名单则显示 `移出白名单`）

4. **手动按需诊断（`手动诊断`）**
   - 当扩展主开关开启时，每条推文右上角 `...` 旁挂载极简盾牌图标按钮。
   - **场景 A（自动扫描关闭 / 短文本被跳过 / 尚未扫描）**：点击盾牌按钮 -> 胶囊位置显示 `诊断中...` -> 立即以高优先级发起单条 Stage 2 诊断（跳过短文本限制；若缓存已有结果则直接展开缓存结果）。
   - **场景 B（已有诊断结果）**：点击盾牌按钮等同于打开 Popover。
   - **场景 C（扩展总开关关闭 `enabled = false`）**：不注入任何页内元素，保持 X 页面 100% 原始状态。

---

### 3.4 Popup 与 Options 页面规范

> **UI 文案红线**：所有可见文案均引用 `docs/UI_COPY.md`，**严禁**添加多行功能介绍、原理说明或冗长免责声明。

#### Popup（宽度约 320px）
1. **顶栏**：图标 + `X AI Shield` + 总开关（`启用`）。
2. **异常提示条（按需显示，最多 1 行）**：仅在未配置 API Key / 鉴权失败 / 限流冷却时显示紧凑状态条，点击跳转 Options。
3. **核心控制区**：
   - `自动扫描` 开关（默认开启）
   - `处理模式` 分段选择器：`仅标记`（默认） / `折叠` / `隐藏`
   - `判定阈值` 滑块（范围 `50–95`，步长 `5`，默认 `65`，右侧实时数字显示）
4. **今日数据（3 列紧凑数字卡）**：
   - `今日扫描` | `已拦截` | `缓存命中`（每日本地零点自动归零）
5. **底栏**：当前 Provider/Model 简短标识（如 `gemini-2.5-flash`）+ `设置` 按钮（打开 Options 页）。

#### Options（单列卡片布局）
1. **模型与接口（Provider 配置）**
   - 接口类型单选：`Gemini`（默认） / `OpenAI 兼容` / `自定义 API`
   - 字段：`Base URL`、`API Key`（密码框 + 显隐切换，仅存本地 `chrome.storage.local`）、`模型名称`
   - 按钮：`测试连接`（调用 `provider.testConnection()`，行内展示 `连接成功 · 420ms` 或简短错误码）+ `保存`
2. **检测偏好（Detection）**
   - `处理模式`（与 Popup 同步）
   - `判定阈值`（与 Popup 同步）
   - `理由语言`：`中文`（默认） / `English`
   - `惯犯自动升级`：开关（默认开）+ 触发次数 `N`（数字输入 `2–10`，默认 `3`）
   - 本地缓存行：显示 `已缓存 X 条` + `清空缓存` 按钮
3. **账号名单（Lists）**
   - 3 个 Tab：`白名单` | `屏蔽列表` | `惯犯账号`
   - `白名单` / `屏蔽列表`：支持 `@handle` 输入框 + `添加`（自动规范化去 `@`、去空格、转小写，校验合法 X handle 格式 `[a-z0-9_]{1,15}`），列表每项支持一键 `移除`。
   - `惯犯账号`：展示被自动升级的账号及命中次数，支持一键 `移至白名单` 或 `移至屏蔽列表` 或 `移除`（重置计数）。

---

## 4. 存储结构与构建交付要求

### 4.1 `chrome.storage.local` 数据键规划
- `settings`: `{ enabled, autoScan, mode, threshold, rubricVersion, reasonLang, escalationEnabled, escalationThreshold, activeProvider, providers: { gemini, openai_compatible, custom_api } }`
- `lists`: `{ whitelist: string[], blocklist: string[] }`
- `postCache`: `{ [postId]: { score, verdict, reason, signals, source, model?, cachedAt, lastAccessedAt } }`（TTL 7 天，LRU <= 3,000）
- `accountStats`: `{ [handle]: { recentAiPostIds: string[], lastHitAt, autoEscalated, escalatedAt? } }`（TTL 30 天，LRU <= 1,000）
- `dailyStats`: `{ date: 'YYYY-MM-DD', scannedIds: string[], flaggedIds: string[], cacheHitIds: string[] }`（或紧凑去重集合 + 计数，跨日重置）

### 4.2 Manifest V3 与构建要求
- **技术栈**：TypeScript（strict 模式）+ Vite 构建，产物完整输出至 `dist/`，开箱即可在 `chrome://extensions` 加载。
- **权限最小化**：
  - `permissions`: `["storage"]`
  - `host_permissions`: `["https://x.com/*", "https://twitter.com/*", "https://*/*", "http://localhost/*"]`（v0.1.0 方案，因本地加载需支持任意 BYOK / 本地代理 / 自建 API 域名；v0.2.0 起已改为按需申请的 `optional_host_permissions`，见文首变更说明）。
- **图标资源**：提供 `16x16`、`48x48`、`128x128` 三套 PNG 图标并在 `manifest.json` 的 `icons` 与 `action.default_icon` 正确声明。
- **隐私与安全**：API Key 仅保存在本地 `chrome.storage.local`，绝不写入页面 `localStorage`、不输出至 `console.log`、不以 URL query 参数明文传递。

---

## 5. 验收标准清单（Acceptance Criteria）

可按以下清单逐项验证 MVP v0.1.0 交付质量：

### A. 构建与加载
- [ ] `npm run build`（或对应 Vite 构建命令）零 TypeScript / 打包错误，输出合法 MV3 扩展至 `dist/`。
- [ ] `dist/` 包含 `manifest.json`（`manifest_version: 3`）及 `16/48/128` 三尺寸 PNG 图标，可在 Chrome 本地成功 Load unpacked 且无 Manifest 报错。

### B. 默认配置与 Popup / Options
- [ ] 首次安装默认开启扩展、开启自动扫描、默认模式为 **`badge`（仅标记）**、默认阈值为 **`65`**、默认理由语言为 **`zh`**、默认 Provider 为 **`gemini` (`gemini-2.5-flash`)**。
- [ ] Popup、Options 与页内胶囊均无大段解释说明文字，界面简洁紧凑。
- [ ] Options 配置 Gemini / OpenAI-compatible / Custom API 后，点击「测试连接」可返回真实延迟与成功/失败结果；API Key 仅存于 `chrome.storage.local` 且在输入框默认脱敏。
- [ ] 拖动阈值滑块或切换模式（仅标记 / 折叠 / 隐藏）后，已打开的 X 标签页中已诊断推文即时刷新展示形态，无需刷新页面或重调 LLM。

### C. Stage 1 本地检测与缓存
- [ ] 加入白名单的账号推文不发 LLM 请求、不显示胶囊、不被折叠或隐藏；移除后恢复正常检测。
- [ ] 加入屏蔽列表的账号推文不发 LLM 请求，立即按当前模式标记/折叠/隐藏（`score: 100`）。
- [ ] 包含典型 LLM 泄露前缀（如 `"As an AI language model"` / `"当然，以下是一条推文"`）的推文在 Stage 1 直接命中，零 LLM 调用。
- [ ] 纯图片/纯表情或低于字数门槛的短推文在自动扫描时跳过 Stage 2，不浪费 Token。
- [ ] 同一推文滚动离开再滚回或刷新页面后命中 `postCache`，`缓存命中` 计数 +1 且无重复网络请求；在 Options 清空缓存后再次扫描重新请求 LLM。
- [ ] 同一账号累计命中 `N`（默认 `3`）条不同高置信 AI 推文后自动进入惯犯状态，其第 4 条新推文在 Stage 1 直接标记为惯犯（零 LLM 调用），且出现在 Options「惯犯账号」Tab 中。

### D. Stage 2 批量诊断与三适配器
- [ ] 所有 LLM 请求均在 Background Service Worker 的 Network 面板发出，X 页面主线程无跨域请求与 CORS 报错。
- [ ] 滚动时间线时仅视口附近推文入队，请求按 5–8 条合并批量发出，同一 `postId` 不重复发送，并发批次不超过 2 个。
- [ ] 使用 Gemini (`gemini-2.5-flash`) 能稳定返回合法 JSON 并正确解析中文/英文混合批次；OpenAI-compatible 与 Custom API 适配器遵循同一 `DiagnosisProvider` 接口且可通过单测或实测联调。
- [ ] 断网、401 无效密钥、429 限流或模型返回畸形 JSON 时，扩展不崩溃、不死循环重试，并在 Popup 或手动触发胶囊处优雅提示。

### E. 页内 X 体验与交互
- [ ] 在 Home 时间线、个人主页与推文回复串均能正常工作；快速滚动无明显掉帧或正文向下跳动（Zero CLS）。
- [ ] 在 X 的 Light / Dim / Lights Out 三种主题下，胶囊与 Popover 均清晰可读、对比度良好。
- [ ] `badge` 模式下：`ai` 显示红/珊瑚色胶囊（含分数与单行短理由），`uncertain` 显示琥珀色胶囊，`human` 显示紧凑低对比微胶囊；`fold` 模式下仅 `ai` 折叠为单行条且可「展开原文」/「屏蔽账号」；`hide` 模式下仅 `ai` 隐藏且不破坏 X 虚拟滚动。
- [ ] 点击任意胶囊打开 Popover，展示完整一句话理由、来源、Signals 标签及「重新诊断 / 屏蔽该账号 / 加入白名单」一键操作，各操作即时生效。
- [ ] 关闭「自动扫描」后，点击任意推文右上角盾牌按钮可成功触发「手动诊断」（对短文本同样生效）。
- [ ] 在 `badge` 模式下，命中 `score >= threshold` 的去重推文正确计入 Popup 的 `今日扫描` 与 `已拦截`。
