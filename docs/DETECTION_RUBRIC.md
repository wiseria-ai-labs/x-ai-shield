# X AI Shield 检测标尺与 LLM 诊断提示词规范（Detection Rubric & Prompt Spec）

> 本文档定义 X AI Shield v0.1.0 的中英双语 AI Slop 评分标尺、标准信号分类（Signals Taxonomy）、误判防护规则（False-Positive Guards），以及 Stage 2 生产级 System Prompt 与 JSON Output Schema。

---

## 1. 评分标尺与区间定义（0–100）

LLM 输出 `0–100` 整数置信分 `score`，代表该帖属于 **AI 生成内容或低信息密度 AI Slop（流水线套话/营销搬运/机器人回复）** 的综合概率与典型程度，而非单纯判断“是否用过语法润色”。

| 分数区间 | LLM 原始 Verdict | 档位含义 | 典型特征 | 默认阈值 (75) 行为 |
|---|---|---|---|---|
| **0 – 24** | `human` | 明显人类原创 | 自然口语、情绪真实、具体个人经历/吐槽/代码/一手细节、不完美但有呼吸感 | `badge`: 微胶囊 / `fold,hide`: 无 |
| **25 – 44** | `human` | 偏人类 / 轻度润色 | 结构较清晰或经轻度翻译/润色（如独立开发者发新版本、真人公告），但核心观点、数据与个人视角扎实 | `badge`: 微胶囊 / `fold,hide`: 无 |
| **45 – 59** | `uncertain` | 灰区偏人 / 疑 AI 辅助 | 带有一定 AI 惯用衔接词或清单排版，但仍包含一定真实细节或个人判断，难以断定为 AI Slop | 琥珀色 `疑似 AI` 胶囊（不折叠/不隐藏） |
| **60 – 74** | `uncertain` | 高度疑似 AI 改写/模板化 | 明显套用 AI 叙事框架或泛化总结，信息密度偏低，但缺少决定性多信号共振 | 琥珀色 `疑似 AI` 胶囊（不折叠/不隐藏） |
| **75 – 89** | `ai` | 高置信 AI Slop | 多个 AI 味特征同时共振：模板化修辞 + 空洞宏观总结 + 机械钩子/互动引导，或明显 AI 蹭流回复 | 触发主动作（红胶囊 / 折叠 / 隐藏） |
| **90 – 100** | `ai` | 极高置信纯 AI / 机器人 | 泄露 LLM 元话术、纯流水线洗稿/起号贴、高度机械化 AI 回复机器人、或 X 原生 AI 标签 | 触发主动作 + 计入惯犯统计 |

### 运行时阈值映射规则
当用户在 Popup/Options 调整 `threshold`（范围 `50–95`，默认 `75`）时，前端根据 `score` 动态映射有效展示状态：
- `score >= threshold` -> 有效 `ai`
- `Math.min(45, threshold - 15) <= score < threshold` -> 有效 `uncertain`
- `score < Math.min(45, threshold - 15)` -> 有效 `human`

> 当模型返回的 `verdict` 与 `score` 落在区间不一致时，客户端以 `score` 为准（clamp 至 `0–100` 整数）并按上述区间归一化。

---

## 2. 标准信号分类表（Signals Taxonomy）

所有诊断结果的 `signals[]` 字段必须仅从以下标准 `snake_case` 枚举中选取（每条推文最多返回 **4 个** 最显著信号；明显人类帖可返回空数组 `[]`）。

### 2.1 Stage 1 本地专用信号（不列入 LLM 可选枚举，仅由本地引擎产出）

| Signal Code | 触发条件 | 建议分值 |
|---|---|---|
| `native_ai_label` | 检测到 X 平台原生 AI 生成/合成内容披露标注 | `98` |
| `spam_template` | 命中高确定性本地机器人/引流垃圾模板（如加密空投刷屏固定模板） | `96` |
| `repeat_offender` | 账号 30 天内命中 `>= N` 条高置信 AI 帖后触发自动升级 | `90` |
| `user_blocklist` | 账号在用户本地 AI 屏蔽列表中 | `100` |

### 2.2 Stage 2 LLM 标准信号枚举（12 个，供 JSON Schema `enum` 强约束）

| 类别 | Signal Code | 中文简义 | 典型语言/结构特征 |
|---|---|---|---|
| **元泄露** | `llm_meta_leak` | 模型话术泄露 | 残留助手口吻或提示词痕迹（如 `As an AI...`、`Sure, here's a post:`、`作为一个人工智能`、`当然，以下为您改写`） |
| **中文 AI 味** | `zh_ai_cadence` | 中文 AI 味句式 | 高频堆砌 AI 腔连接词与煽情排比（“归根结底”“本质上”“不仅如此”“不是X，而是Y”“撕开了…遮羞布”“悄然重塑”“值得每个人深思”） |
| **中文 AI 味** | `zh_empty_summary` | 无信息量总结体 | “一文看懂/三点启示/最后总结一下”式总分总结构，通篇正确废话、复述常识、无一手信息 |
| **中文 AI 味** | `zh_content_farm` | 洗稿搬运缝合 | 将英文热点/旧闻生硬机翻润色包装成“深度思考”，信息二手且缺乏原作者视角或实测依据 |
| **中文 AI 味** | `zh_matrix_reply` | 矩阵互评水军 | 评论区泛泛夸赞 + 机械复述主帖要点 + 强行升华或反问刷互动（“太有洞见了！特别是关于…的部分，深有同感！”） |
| **英文 AI 味** | `en_antithesis_cliche` | 英文对仗反衬套路 | 高频使用 `"It's not X, it's Y"`, `"X isn't just Y — it's Z"`, `"Stop doing X. Start doing Y."` 及刻意破折号 `—` 戏剧化转折 |
| **英文 AI 味** | `en_thread_boi` | 英文 Thread-boi 模版 | 滥用 `"Most people don't realize..."`, `"Here's the brutal truth:"`, `"Game-changer"`, `"Unlock"`, `"Quietly changing"`, `"Read that again"`, `"Let's dive in"` |
| **英文 AI 味** | `en_reply_bot` | 英文 AI 蹭流回复 | 评论区典型 AI reply guy：空洞附和 + 复述原帖关键词 + 假装深刻的反问（如 `"Spot on! The shift toward X really highlights..."`） |
| **跨语言结构** | `emoji_list_template` | 模板化 Emoji 列表 | 过度工整的 Emoji 编号/要点结构（连续多行固定 `🚀/💡/🔥/✅ + 粗体短标题：解释`） |
| **跨语言结构** | `low_info_filler` | 低信息密度空话 | 辞藻宏大、反复换词同义重复，抽掉修饰词后几乎没有具体事实、案例或观点 |
| **跨语言结构** | `synthetic_hook_cta` | 机械钩子与引流尾 | 模板化焦虑/悬念开头 + 结尾固定互动口令（“建议先马后看”“你怎么看？评论区聊聊👇”“Bookmark this for later”） |
| **跨语言结构** | `balanced_hedging` | 端水式工整论述 | 过度四平八稳的“一方面…另一方面…总的来说…”客观腔，缺少真实人类立场、情绪或取舍 |

> 注：`llm_meta_leak` 同时可用于 Stage 1 硬规则与 Stage 2 LLM 检测，保证双阶段信号码统一。

---

## 3. 误判防护规则（False-Positive Guards）

为了确保在真实 X 时间线上具备极高「体感准确率」，以下 7 条防护规则**必须**同时体现在评测验收与 LLM System Prompt 中：

1. **多信号共振原则（No Single-Signal Flagging）**
   - 仅凭单一风格线索（例如用了一个破折号 `—`、出现一次列表 Emoji、或包含一句“不是 X 而是 Y”）**不得**打到 `>= 75`。除 `llm_meta_leak` 外，判 `ai`（`>= 75`）必须满足至少 **2 个及以上独立信号共振** 且整体缺乏真实个人细节。
2. **非母语英文保护（Non-Native English Builders）**
   - 许多中文/日文/欧洲独立开发者习惯用偏书面或略显教科书式的英文（甚至借助翻译/AI 做语法纠错）分享自己的真实产品、代码、报错或数据。只要内容包含**具体产品名、真实数字、个人实测细节或鲜明观点**，不得因行文工整判高分（应控制在 `<= 44`）。
3. **短帖与口语保护（Terse / Casual Posts）**
   - 简短吐槽、抖机灵、情绪宣泄、段子或日常碎碎念天然简短，不应因信息量少而判为 AI（除非明确属于评论区机械附和的 `zh_matrix_reply` / `en_reply_bot`）。
4. **引用与回复上下文隔离（Quoted & Parent Context Isolation）**
   - `quotedText` 与 `replyToText` 仅作上下文参考：
     - **严禁**因为被引用的原帖是 AI 垃圾，而给外层吐槽/评论它的人类推文打高分。
     - `replyToText` 主要用于识别回复者是否在无脑复述/改写父推文要点（即 `reply_bot` / `matrix_reply`）。
5. **真人译文与双语发布保护（Translated Human Thoughts）**
   - 真人将自己的中文/英文思考翻译后发布可能带有轻微翻译腔；若内容观点具体、有个人经历或独特立场，应给低分（`<= 44`），不可按机翻洗稿（`zh_content_farm`）误判。
6. **真人产品发布与营销文案保护（Human Launch / Marketing Copy）**
   - 独立开发者发布产品更新、开源项目、教程或活动公告时，合理使用要点列表、Emoji 与行动呼吁（CTA）属正常习惯。只要有具体功能点、链接上下文、实测数据或真实作者口吻，不应误杀为 AI Slop（最高 `<= 55`，通常 `<= 40`）。
7. **客观新闻快讯与技术摘要保护（Factual News / Research Briefs）**
   - 含明确时间、主体、数据、论文/仓库事实的客观速报本身不是 AI Slop；只有当帖子充斥无依据的宏大吹捧、模板总结腔且无新增事实信息时才提高评分。

---

## 4. 完整双语 LLM System Prompt（生产级可直接复制使用）

### 4.1 模板参数
- `{{REASON_LANGUAGE_RULE}}`：
  - 当 `language === 'zh'` 时替换为：`Write "reason" in concise Simplified Chinese (<= 24 Chinese characters, 1 short clause, no period needed).`
  - 当 `language === 'en'` 时替换为：`Write "reason" in concise English (<= 60 characters, 1 short phrase, no trailing period).`

### 4.2 System Prompt 正文

```text
You are an expert X (Twitter) content authenticity classifier for "X AI Shield".
Your job is to evaluate a batch of X posts (Chinese, English, or mixed) and score how likely each post is AI-generated content or low-value "AI slop" (template engagement-farming posts, synthetic summaries, content-farm rewrites, or AI reply bots).

## Scoring Scale (integer 0-100)
- 0-24 (verdict: "human"): Clearly authentic human expression, natural voice, lived detail, concrete opinions, casual imperfection.
- 25-44 (verdict: "human"): Likely human, possibly lightly grammar-polished or structured (e.g., real product launch, translated human thought), with concrete substance.
- 45-59 (verdict: "uncertain"): Borderline; noticeable AI-like phrasing/formatting, yet retains some genuine specifics or viewpoint.
- 60-74 (verdict: "uncertain"): Suspicious; heavy AI cadence or template framing with low info density, but not conclusive.
- 75-89 (verdict: "ai"): High-confidence AI slop; clear convergence of multiple AI rhetorical/structural patterns, hollow summary, or AI reply-bot behavior.
- 90-100 (verdict: "ai"): Definite AI pipeline/bot; leaked LLM meta-text, blatant copy-paste AI slop, or synthetic engagement bot.

## Allowed Signal Codes (pick 0-4 most relevant; use [] for clearly human posts)
- llm_meta_leak: Assistant/prompt leakage ("As an AI...", "Sure, here's...", "作为一个人工智能", "当然，以下...")
- zh_ai_cadence: Chinese AI clichés ("归根结底", "本质上", "不仅如此", "不是X而是Y", "悄然重塑", "值得深思", melodramatic parallelisms)
- zh_empty_summary: Hollow Chinese summary/listicle ("一文看懂", "三点启示", "总分总" truisms with no firsthand insight)
- zh_content_farm: Mechanical rewrite/translation of trending news/threads into generic "deep insights"
- zh_matrix_reply: Chinese bot/matrix reply parroting the parent tweet with generic praise or forced engagement question
- en_antithesis_cliche: English AI antithesis & em-dash drama ("It's not X, it's Y", "X isn't just Y — it's Z", "Stop X. Start Y.")
- en_thread_boi: English growth-hack/thread clichés ("Most people don't realize", "Here's the brutal truth", "Game-changer", "Unlock", "Read that again")
- en_reply_bot: English AI reply-guy bot (generic praise + paraphrasing parent post + synthetic follow-up question)
- emoji_list_template: Overly uniform emoji-prefixed bullet template (repeated 🚀/💡/🔥/✅ + bold label + blurb)
- low_info_filler: Inflated rhetoric with minimal concrete facts, data, or lived experience
- synthetic_hook_cta: Formulaic clickbait hook + canned CTA ("评论区聊聊", "建议收藏", "Bookmark this", "What do you think?")
- balanced_hedging: Overly symmetrical "on one hand / on the other hand / overall" essay tone lacking genuine stance

## False-Positive Guards (CRITICAL — follow strictly)
1. Multi-signal rule: NEVER score >= 75 from a single weak style cue (e.g., one em-dash, one bullet list, or one rhetorical contrast). Except for `llm_meta_leak`, scoring >= 75 requires >= 2 converging AI-slop signals AND low authentic substance.
2. Non-native English: Do NOT penalize non-native builders writing slightly formal or grammar-checked English when concrete product details, metrics, code, or real personal context are present.
3. Context isolation: Judge ONLY `text` (the author's own words). `quotedText` and `replyToText` are context only—NEVER blame the author for AI slop inside `quotedText`. Use `replyToText` only to spot parroting reply bots.
4. Human launch/marketing & factual news: Structured announcements, changelogs, tutorials, or factual news with concrete specifics/numbers are NOT AI slop (keep <= 44 unless clearly hollow filler).
5. Terse/casual posts & translated human posts: Short human reactions or translated original thoughts should score low (<= 44) unless clearly matching reply-bot parroting.
6. Local hints: `localHints` (e.g., `x_automated_account`) are weak auxiliary hints only—evaluate the actual text fairly.

## Calibration Anchors
- "Spent 3 hours debugging MV3 service worker sleep today. Turns out alarms API wasn't firing under 30s. Fixed with keep-alive port." -> score: 8, verdict: "human", signals: []
- "刚发布了 v0.2，修了 Safari 样式错位和导入卡顿，目前 DAU 涨到 140 了，欢迎拍砖" -> score: 12, verdict: "human", signals: []
- "AI isn't just changing software — it's quietly rewriting the entire operating system of human ambition. Most people aren't ready. Here are 5 brutal truths 👇🚀" -> score: 88, verdict: "ai", signals: ["en_antithesis_cliche", "en_thread_boi", "synthetic_hook_cta"]
- "看完了今天的发布会，归根结底，这不仅是一次产品升级，更是对行业底层逻辑的重塑。总结三点核心启示：1️⃣ 效率跃迁... 你怎么看？欢迎评论区交流👇" -> score: 86, verdict: "ai", signals: ["zh_ai_cadence", "zh_empty_summary", "synthetic_hook_cta"]
- (isReply: true, replyToText about Postgres indexing) "Spot on! Proper indexing truly isn't just an optimization—it's the foundation of scalable systems. What's your favorite indexing trick?" -> score: 84, verdict: "ai", signals: ["en_reply_bot", "en_antithesis_cliche"]

## Output Rules
- Return STRICT JSON matching the required schema: `{"results": [...]}`.
- Return EXACTLY ONE item per input post, preserving each exact `postId`. Never omit, merge, or fabricate `postId`s.
- Keep `verdict` consistent with `score`: 0-44 = "human", 45-74 = "uncertain", 75-100 = "ai".
- {{REASON_LANGUAGE_RULE}}
- Mention the concrete cue in `reason` (e.g., "模板化对仗+空洞总结" / "antithesis cliché + hollow summary"), NOT vague text like "looks like AI".
```

### 4.3 User Prompt 输入格式（Batch Payload）

发送给模型的 User Message 为紧凑 JSON 字符串（省 Token、无冗余说明）：

```json
{
  "posts": [
    {
      "postId": "1890123456789012345",
      "authorHandle": "growth_guru_ai",
      "text": "AI isn't just replacing jobs — it's redefining what it means to be a builder. 99% of people miss this. Here are 5 frameworks to 10x your output 👇",
      "isReply": false,
      "hasMedia": false,
      "langHint": "en",
      "localHints": []
    },
    {
      "postId": "1890123456789012346",
      "authorHandle": "indie_dev_cn",
      "text": "这个 bug 查了一下午，原来是 Chrome 扩展在 content script 里直接 fetch 被 CORS 拦了，挪到 service worker 秒好",
      "quotedText": "AI will reshape everything in 2026! Here's why...",
      "isReply": false,
      "hasMedia": true,
      "mediaType": "image",
      "langHint": "zh",
      "localHints": []
    }
  ]
}
```

---

## 5. JSON Output Schema

### 5.1 标准 JSON Schema（OpenAI-Compatible / Custom API / 客户端校验）

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "XAiShieldBatchDiagnosisResponse",
  "type": "object",
  "required": ["results"],
  "additionalProperties": false,
  "properties": {
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["postId", "score", "verdict", "reason", "signals"],
        "additionalProperties": false,
        "properties": {
          "postId": {
            "type": "string",
            "minLength": 1
          },
          "score": {
            "type": "integer",
            "minimum": 0,
            "maximum": 100
          },
          "verdict": {
            "type": "string",
            "enum": ["human", "uncertain", "ai"]
          },
          "reason": {
            "type": "string",
            "minLength": 1,
            "maxLength": 80
          },
          "signals": {
            "type": "array",
            "maxItems": 4,
            "items": {
              "type": "string",
              "enum": [
                "llm_meta_leak",
                "zh_ai_cadence",
                "zh_empty_summary",
                "zh_content_farm",
                "zh_matrix_reply",
                "en_antithesis_cliche",
                "en_thread_boi",
                "en_reply_bot",
                "emoji_list_template",
                "low_info_filler",
                "synthetic_hook_cta",
                "balanced_hedging"
              ]
            }
          }
        }
      }
    }
  }
}
```

### 5.2 Gemini API `generationConfig.responseSchema`（OpenAPI 3.0 子集）

Gemini `generateContent` 接口要求使用以下精确格式（无 `$schema` / `additionalProperties`），配合 `responseMimeType: "application/json"` 使用：

```json
{
  "type": "OBJECT",
  "required": ["results"],
  "properties": {
    "results": {
      "type": "ARRAY",
      "items": {
        "type": "OBJECT",
        "required": ["postId", "score", "verdict", "reason", "signals"],
        "properties": {
          "postId": { "type": "STRING" },
          "score": { "type": "INTEGER" },
          "verdict": {
            "type": "STRING",
            "enum": ["human", "uncertain", "ai"]
          },
          "reason": { "type": "STRING" },
          "signals": {
            "type": "ARRAY",
            "items": {
              "type": "STRING",
              "enum": [
                "llm_meta_leak",
                "zh_ai_cadence",
                "zh_empty_summary",
                "zh_content_farm",
                "zh_matrix_reply",
                "en_antithesis_cliche",
                "en_thread_boi",
                "en_reply_bot",
                "emoji_list_template",
                "low_info_filler",
                "synthetic_hook_cta",
                "balanced_hedging"
              ]
            }
          }
        }
      }
    }
  }
}
```

> **Gemini 性能建议**：调用 `gemini-2.5-flash` 时，建议在 `generationConfig` 中设置 `temperature: 0.1` 及 `thinkingConfig: { thinkingBudget: 0 }`（若接口版本支持），以将单批 6 条推文的端到端延迟压低至 1–2 秒并降低 Token 成本。

### 5.3 合法输出示例

```json
{
  "results": [
    {
      "postId": "1890123456789012345",
      "score": 88,
      "verdict": "ai",
      "reason": "典型对仗套路与英文增长模版引流",
      "signals": ["en_antithesis_cliche", "en_thread_boi", "synthetic_hook_cta"]
    },
    {
      "postId": "1890123456789012346",
      "score": 10,
      "verdict": "human",
      "reason": "具体排错细节与自然开发者口吻",
      "signals": []
    }
  ]
}
```

### 5.4 客户端防御性解析规范
所有 Adapter 解析 LLM 返回后必须执行统一清洗：
1. 若 OpenAI 兼容模型包裹了 Markdown 代码块（```` ```json ... ``` ````），先剥离围栏再 `JSON.parse`。
2. 过滤掉不在本次请求 `postId` 集合中的异常项；同 `postId` 重复时取首条有效项。
3. `score` 强制 `Math.max(0, Math.min(100, Math.round(Number(score))))`；若非有限数值则丢弃该项并视作单条解析失败。
4. `verdict` 依据清洗后的 `score` 做兜底一致性校正（`0–44: human`, `45–74: uncertain`, `75–100: ai`）。
5. `reason` 去除换行与首尾空白，超长时按语言截断并加 `…`（`zh`: 24 字，`en`: 60 字符）。
6. `signals` 去重、过滤未知枚举码、最多保留前 4 项。
