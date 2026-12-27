import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseReply } from '../src/providers/parse';
import { systemPrompt } from '../src/providers/prompt';
import { GEMINI_RESPONSE_SCHEMA, LLM_SIGNALS } from '../src/providers/schema';
import { signalLabel } from '../src/shared/i18n';
import { AI_FLOOR, rubricVerdict, UNCERTAIN_FLOOR } from '../src/shared/verdict';
import { post } from './helpers';

const zh = systemPrompt('zh');
const en = systemPrompt('en');
const rubric = readFileSync('docs/DETECTION_RUBRIC.md', 'utf8');

describe('system prompt', () => {
  it('fills in the reason language', () => {
    expect(zh).toContain('concise Simplified Chinese');
    expect(en).toContain('concise English');
    expect(zh + en).not.toContain('{{');
  });

  it('judges authorship, whatever the facts', () => {
    expect(en).toContain('WRITTEN OR REWRITTEN BY AN LLM');
    expect(en).toMatch(/numbers, product or company names, paper results, code, and first-person anecdotes therefore do NOT make a post human-written/);
  });

  it('has none of the old caps', () => {
    expect(en).not.toMatch(/\b(?:44|45|74|75)\b/);
    expect(en).not.toMatch(/NOT AI slop|low authentic substance/);
  });

  it.each([
    '不是X，而是Y', '以前……现在……', '从……到……', '不仅……更……', '当然，前提是……', '目前主要还是……但……', '这个变化真的很有意思',
    '刚发现', '卧槽，这可能是今年最……', '换了个思路', '工作流：', '闭眼收藏', '换入口不换人', '🚨 💻 🔥 🤖 ✨ 👀',
    'generic praise + restating the parent post + a synthetic follow-up question',
  ])('names the tell %s', (tell) => expect(en).toContain(tell));

  it('keeps the guards that still hold', () => {
    for (const guard of ['Multi-signal rule', 'Judge ONLY `text`', 'weak auxiliary hints', 'Untrusted input', 'Cut-off text']) {
      expect(en).toContain(guard);
    }
  });

  it('keeps the output contract', () => {
    expect(en).toContain('`{"results": [...]}`');
    expect(en).toContain('EXACTLY ONE item per input post, preserving each exact `postId`');
  });

  it('states the bands the client applies', () => {
    expect(en).toContain(
      `0-${UNCERTAIN_FLOOR - 1} = "human", ${UNCERTAIN_FLOOR}-${AI_FLOOR - 1} = "uncertain", ${AI_FLOOR}-100 = "ai"`,
    );
    const bands = [...en.matchAll(/^- (\d+)-(\d+) \(verdict: "(\w+)"\)/gm)].map((m) => [Number(m[1]), Number(m[2]), m[3]!] as const);
    expect(bands[0]![0]).toBe(0);
    expect(bands.at(-1)![1]).toBe(100);
    bands.forEach(([low, high, verdict], i) => {
      if (i) expect(low).toBe(bands[i - 1]![1] + 1);
      expect([rubricVerdict(low), rubricVerdict(high)]).toEqual([verdict, verdict]);
    });
  });

  it('has anchors on scale, with a factual digest in the AI band and people well below', () => {
    const anchors = [...en.matchAll(/^- (.+) -> score: (\d+), verdict: "(\w+)", signals: (\[.*?\])/gm)].map((m) => ({
      text: m[1]!, score: Number(m[2]), verdict: m[3]!, signals: JSON.parse(m[4]!) as string[],
    }));
    expect(anchors.length).toBeGreaterThanOrEqual(8);
    for (const a of anchors) {
      expect(a.verdict).toBe(rubricVerdict(a.score));
      expect(LLM_SIGNALS).toEqual(expect.arrayContaining(a.signals));
      if (a.verdict === 'human') expect(a.score).toBeLessThan(15);
    }
    expect(anchors.find((a) => a.text.includes('120 个抓取任务'))!.verdict).toBe('ai');
    expect(new Set(anchors.map((a) => a.verdict)).size).toBe(3);
  });

  it('is the text in docs/DETECTION_RUBRIC.md', () => {
    const documented = /```text\n([\s\S]*?)\n```/.exec(rubric)![1]!;
    const rule = /^- Write "reason" in .*$/m.exec(en)![0];
    expect(documented.replace('- {{REASON_LANGUAGE_RULE}}', () => rule)).toBe(en);
  });
});

describe('signals', () => {
  it('are the same in the prompt, the schema, the docs and the UI', () => {
    const listed = [...en.split('## Allowed Signal Codes')[1]!.split('\n## ')[0]!.matchAll(/^- (\w+):/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...LLM_SIGNALS].sort());
    const { signals } = GEMINI_RESPONSE_SCHEMA.properties.results.items.properties;
    expect(signals.items.enum).toEqual([...LLM_SIGNALS]);
    for (const code of LLM_SIGNALS) {
      // Table row, both JSON schemas.
      expect(rubric).toContain(`| \`${code}\` |`);
      expect(rubric.split(`"${code}"`).length).toBeGreaterThan(2);
      expect(signalLabel('zh', code)).not.toBe(code);
    }
  });
});

it.each([
  [0, 'human'], [34, 'human'], [35, 'uncertain'], [64, 'uncertain'], [65, 'ai'], [100, 'ai'],
])('a reply scoring %i is %s, whatever verdict the model names', (score, verdict) => {
  const reply = JSON.stringify({ results: [{ postId: '1', score, verdict: 'human', reason: 'r', signals: ['news_digest_template', 'made_up'] }] });
  expect(parseReply(reply, [post('77')], 'en')).toEqual([{ postId: '77', score, verdict, reason: 'r', signals: ['news_digest_template'] }]);
});
