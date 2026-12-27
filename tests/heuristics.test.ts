import { describe, expect, it } from 'vitest';
import { runHeuristics } from '../src/engine/heuristics';
import { runStage1, type Stage1Context } from '../src/engine/stage1';
import { isShortText, truncate } from '../src/shared/text';
import { req, result } from './helpers';

describe('hard rules', () => {
  it.each([
    'As an AI language model, I cannot share personal opinions.',
    'As an AI language model',
    'Great question. As an AI assistant, I cannot provide financial advice.',
    "I'm sorry, but as an AI language model I don't have personal opinions",
    "As an AI, I'm unable to browse the internet",
    '抱歉，作为一个大型语言模型，我没有个人观点',
    "Sure! Here's a tweet: Discipline is freedom.",
    "Sure! Here's a tweet about productivity:",
    'Sure, here are 3 engaging tweets for your launch',
    "Certainly! Here's a punchy LinkedIn-style post about focus: Win the morning.",
    'Here is a rewritten version of your tweet',
    '作为一个人工智能，我无法表达个人观点',
    '作为一个人工智能语言模型，我不能提供建议',
    '当然，以下是一条推文：每天进步一点点',
    '好的，以下是为您改写的文案',
  ])('flags leaked assistant text: %s', (text) => {
    expect(runHeuristics(text).hard).toBe('llm_meta_leak');
  });

  it.each([
    'Why does ChatGPT start with "As an AI language model, I" every time lol',
    'As an AI model engineer I spend most days cleaning data',
    'As an AI language model researcher I disagree with this take',
    "Sure, here's my take: the API is fine",
    '作为一个人工智能从业者，我觉得这个方向不对',
    '作为大模型工程师，每天都在洗数据',
    '他回复我“作为一个人工智能，我无法回答”，笑死',
    '当然，以下情况除外',
    'Our airdrop is live, claim now at https://example.com',
  ])('leaves people alone: %s', (text) => {
    expect(runHeuristics(text).hard).toBeUndefined();
  });

  it.each([
    "Here's the improved version of our onboarding flow, shipped today after 3 weeks of user interviews",
    "Here's the revised version of my landing page, feedback welcome",
    '作为 AI 助手，我觉得 Cursor 已经够用了，但写测试还是得自己来',
    '作为AI，我们应该怎么看待它的边界？',
    '作为AI助手，无法访问本地文件，太鸡肋了',
    'As an AI assistant, I find Cursor good enough but tests are still on me',
    'Great question. As an AI assistant, I think growth matters.',
    "Sure, here's the tweet I was talking about",
    "Sure, here's a thread on how we did it: https://x.com/a/status/1",
    "Sure, here's a tweet about it https://x.com/a/status/1",
    "Of course, here's the reply I got from support: we do not refund",
    '好的，这是新版本',
    '没问题，这是我之前的帖子',
    '好的，下面是更新后的版本，大家试试',
    '以下是优化后的版本，加载快了三倍',
  ])('never decides ordinary human phrasing locally: %s', (text) => {
    expect(runHeuristics(text).hard).toBeUndefined();
  });

  it('hands weaker matches to the classifier as a hint', () => {
    for (const text of [
      "Here's the revised version of my landing page, feedback welcome",
      '作为 AI 助手，我觉得 Cursor 已经够用了',
      'My favourite reply so far. As an AI language model, I cannot do that',
      '以下是优化后的版本，加载快了三倍',
    ]) {
      expect(runHeuristics(text)).toEqual({ hints: ['possible_llm_meta_leak'] });
    }
    expect(runHeuristics('Rebuilt the shed roof this weekend').hints).toEqual([]);
  });

  it('needs several independent spam traits', () => {
    expect(runHeuristics('AIRDROP 🚀 guaranteed profits! Claim now 👉 t.me/freecoin').hard).toBe('spam_template');
    expect(runHeuristics('带单老师稳赚不赔，加微信私信领取名额').hard).toBe('spam_template');
    expect(runHeuristics('Join our telegram for the airdrop announcement').hard).toBeUndefined();
  });
});

describe('soft hints', () => {
  it('reports emoji lists and hashtag stuffing without deciding', () => {
    const list = runHeuristics('Tips\n🚀 One\n💡 Two\n🔥 Three\n✅ Four');
    expect(list).toEqual({ hints: ['emoji_list_template'] });
    expect(runHeuristics('hi #a #b #c #d #e').hints).toContain('hashtag_stuffing');
    expect(runHeuristics('1️⃣ a\n2️⃣ b\n3️⃣ c').hints).toEqual([]);
  });
});

describe('short text filter', () => {
  it.each(['', 'gm', '确实', '哈哈哈😂😂😂', 'https://t.co/abcdefghijklmnopqrstuvwxyz0123456789', '@someone @another_user nice one', '一二三四五六七八九十一二三'])(
    'skips %j',
    (t) => expect(isShortText(t)).toBe(true),
  );
  it('keeps text at either limit', () => {
    expect(isShortText('一二三四五六七八九十一二三四')).toBe(false);
    expect(isShortText('a'.repeat(30))).toBe(false);
    expect(isShortText('a'.repeat(29))).toBe(true);
  });
  it('truncates by code point', () => expect(truncate('😀😀😀', 2)).toBe('😀😀'));
});

describe('stage 1 priority', () => {
  const ctx = (over: Partial<Stage1Context> = {}): Stage1Context => ({
    isWhitelisted: () => false,
    isBlocklisted: () => false,
    isEscalated: () => false,
    cached: () => undefined,
    ...over,
  });
  const cached = { ...result('1', 10), source: 'gemini', cached: true };
  const leak = { text: 'As an AI language model, I cannot do that' };
  const source = (o: ReturnType<typeof runStage1>) => (o.kind === 'result' ? [o.record.source, o.record.score] : o.kind);
  const yes = () => true;

  it('applies each rule only when everything above it is silent', () => {
    const r = req('1', leak, { nativeAiLabel: true });
    expect(source(runStage1(r, ctx({ isWhitelisted: yes, isBlocklisted: yes })))).toBe('whitelisted');
    expect(source(runStage1(r, ctx({ isBlocklisted: yes, cached: () => cached })))).toEqual(['blocklist', 100]);
    expect(source(runStage1(r, ctx({ cached: () => cached })))).toEqual(['gemini', 10]);
    expect(source(runStage1(r, ctx({ isEscalated: yes })))).toEqual(['native_label', 98]);
    expect(source(runStage1(req('1', leak), ctx({ isEscalated: yes })))).toEqual(['repeat_offender', 90]);
    expect(source(runStage1(req('1', leak), ctx()))).toEqual(['heuristic', 96]);
    expect(source(runStage1(req('1', { text: 'gm' }), ctx()))).toBe('skipped');
    expect(source(runStage1(req('1'), ctx()))).toBe('classify');
  });

  it('manual bypasses the short filter; force bypasses everything but the lists', () => {
    expect(runStage1(req('1', { text: 'gm' }, { manual: true }), ctx()).kind).toBe('classify');
    const forced = req('1', leak, { nativeAiLabel: true, force: true });
    expect(runStage1(forced, ctx({ isEscalated: yes, cached: () => cached })).kind).toBe('classify');
    expect(source(runStage1(forced, ctx({ isBlocklisted: yes })))).toEqual(['blocklist', 100]);
  });
});
