export const LLM_SIGNALS = [
  'llm_meta_leak',
  'zh_ai_cadence',
  'zh_empty_summary',
  'zh_content_farm',
  'zh_matrix_reply',
  'news_digest_template',
  'en_antithesis_cliche',
  'en_thread_boi',
  'en_reply_bot',
  'emoji_list_template',
  'emoji_punctuation',
  'low_info_filler',
  'synthetic_hook_cta',
  'balanced_hedging',
] as const;

/** OpenAPI subset accepted by Gemini's generationConfig.responseSchema. */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['results'],
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['postId', 'score', 'verdict', 'reason', 'signals'],
        properties: {
          postId: { type: 'STRING' },
          score: { type: 'INTEGER' },
          verdict: { type: 'STRING', enum: ['human', 'uncertain', 'ai'] },
          reason: { type: 'STRING' },
          signals: { type: 'ARRAY', items: { type: 'STRING', enum: [...LLM_SIGNALS] } },
        },
      },
    },
  },
} as const;
