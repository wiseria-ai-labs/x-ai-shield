export interface HeuristicOutcome {
  /** Set only for near-certain matches. */
  hard?: 'llm_meta_leak' | 'spam_template';
  /** Weak cues forwarded to the classifier, never decisive alone. */
  hints: string[];
}

const URL_AHEAD = String.raw`(?!\/\/|\s*(?:https?:\/\/|[\w-]+\.[a-z]{2,}\/))`;
/** "Sure! Here's a / some / 3 …": an assistant handing over a draft, not "here's my" or "here's the". */
const HANDOVER = String.raw`^(?:sure|certainly|of course|absolutely)(?: thing)?\s*[!,.:]\s*here(?:'s|’s| is|'re|’re| are)\s+(?:an?|some|\d+)\s+(?:[\w-]+\s+){0,4}?`;
const REFUSAL_EN = String.raw`i(?:\s+(?:cannot|can(?:'|’)?t|can not)\s+(?:provide|share|express|assist|help with|generate|fulfill|engage in|access|browse|comply)|\s+(?:do not|don(?:'|’)?t)\s+have\s+(?:personal|feelings|opinions|emotions|beliefs|access to|the ability)|(?:\s+am|(?:'|’)m)\s+(?:unable|not able)\s+to)\b`;
const REFUSAL_ZH = String.raw`(?:(?:很|非常|十分)?抱歉\s*[，,]?\s*(?:但)?我?|我)\s*(?:(?:无法|不能|不便|不可以)(?:直接|对此|为[您你]|向[您你]|给[您你])?(?:提供|表达|发表|回答|生成|协助|给出|访问|浏览|参与|满足|讨论|评论|执行)|(?:没有|不具备|不具有)(?:真实的?|个人的?|自己的?|人类的?)?(?:情感|感情|观点|意见|立场|意识|主观))`;

/**
 * Decisive on their own, so each needs something a person would not write in
 * their own post: a self-identified model refusing or speaking as "I", or a
 * draft addressed to whoever asked for it. Everything else is a hint. Only the
 * start of the post counts: further in, people are usually quoting or joking.
 */
const META_LEAKS: RegExp[] = [
  /^(?:(?:i(?:'|’)?m sorry|sorry|i apologi[sz]e|great question)\s*[,.!]\s*(?:but\s+)?)?as an ai language model\s*(?:[.…]*$|,\s*i\b)/i,
  new RegExp(String.raw`^(?:(?:i(?:'|’)?m sorry|sorry|i apologi[sz]e|great question)\s*[,.!]\s*(?:but\s+)?)?as an ai(?: language model| model| assistant)?\s*,?\s*${REFUSAL_EN}`, 'i'),
  new RegExp(String.raw`^(?:(?:很|非常|十分)?抱歉\s*[，,。]\s*)?作为(?:一个|一名|一款)?\s*(?:人工智能|AI|大型?)\s*(?:语言)?\s*(?:大?模型|助手)?\s*[，,]\s*${REFUSAL_ZH}`, 'i'),
  new RegExp(String.raw`${HANDOVER}(?:tweets?|x posts?|twitter (?:post|thread)s?)\s+(?:about|for(?! you\b))\b[^\n:]{0,80}:${URL_AHEAD}`, 'i'),
  new RegExp(String.raw`^(?:sure|certainly|of course|absolutely)\s*!\s*here(?:'s|’s| is) a (?:tweet|x post):${URL_AHEAD}`, 'i'),
  new RegExp(String.raw`${HANDOVER}(?:engaging|punchy|catchy)\s+(?:[\w-]+\s+){0,3}?(?:tweet|post|thread|caption)s?\b[^\n:]{0,60}?(?:\bfor your\b|:${URL_AHEAD})`, 'i'),
  /^(?:(?:sure|certainly|of course|absolutely)(?: thing)?\s*[!,.:]\s*)?here(?:'s|’s| is) (?:an?|the) (?:rewritten|revised|polished|reworded|rephrased|improved) version of your (?:tweet|post|thread|caption)\b/i,
  // "以下是一条…推文：" and "以下是为您改写的文案"; a link after the colon means someone is sharing.
  new RegExp(String.raw`^(?:当然(?:可以)?|好的|没问题)\s*[，,！!。：:]?\s*以下(?:是|为)\s*(?:一条|一则|一篇|几条|[\d一二两三四五]+\s*条)(?:关于[^\n。：:]{1,16}的)?(?:推文|帖子|文案)\s*[：:]${URL_AHEAD}`),
  /^(?:(?:当然(?:可以)?|好的|没问题)\s*[，,！!。：:]?\s*)?以下(?:是|为)\s*为[您你](?:改写|润色|撰写|生成)后?的[^\n。，,：:]{0,8}(?:推文|帖子|文案)/,
];

const SENTENCE = String.raw`(?:^|[\n.!?。！？]\s*)`;
/** Assistant-like phrasing that people use as well; the classifier decides. */
const POSSIBLE_LEAKS: RegExp[] = [
  new RegExp(SENTENCE + String.raw`as an ai (?:language model|model|assistant)\s*(?:,|i\b)`, 'i'),
  new RegExp(SENTENCE + String.raw`作为(?:一个|一名|一款)?\s*(?:人工智能|AI|大型?)\s*(?:语言)?\s*(?:大?模型|助手)?\s*[，,]\s*(?:我|很抱歉|抱歉|无法|不能)`, 'i'),
  /^(?:sure|certainly|of course|absolutely)(?: thing)?\s*[!,.:]\s*here(?:'|’)?s? (?:is |are )?(?:an?|your|the|some|\d+) [^\n:.!?]{0,60}?\b(?:tweet|post|thread|caption|reply|version|rewrite)s?\b/i,
  /^here(?:'|’)?s?(?: is)? (?:an?|the|your) (?:rewritten|revised|polished|reworded|rephrased|improved)\b[^\n]{0,30}\b(?:tweet|post|version|text|caption)\b/i,
  /^(?:当然(?:可以)?|好的|没问题)\s*[，,！!。：:]?\s*(?:以下|下面|这)(?:是|为)[^\n。]{0,16}?(?:推文|帖子|文案|版本|改写|润色)/,
  /^以下(?:是|为)[^\n。]{0,10}(?:改写|润色|优化)后?的(?:推文|帖子|文案|版本|内容)/,
];

const LURE = /airdrop|giveaway|free (?:mint|crypto|tokens?)|passive income|空投|带单|稳赚|日入过万|躺赚|返佣/i;
const GUARANTEE = /guaranteed? (?:profits?|returns?|gains)|\b(?:100|1000)x (?:gains?|guaranteed)|risk[- ]free|稳赚不赔|包赚|保本|无风险/i;
const PUSH = /claim (?:now|yours|your|here)|act (?:now|fast)|(?:dm|message|inbox) me|limited (?:spots|time)|私信(?:我|领取)|速来|立即领取|名额有限/i;
const OFFSITE = /\bt\.me\/|\bwa\.me\/|whatsapp|telegram|电报群|加(?:我)?(?:微信|薇信|v信)|vx[:：]/i;

function hashtagCount(text: string): number {
  return text.match(/(?:^|\s)[#$＃][\p{L}\p{N}_]+/gu)?.length ?? 0;
}

/** At least four lines opening with an emoji bullet. */
function isEmojiList(text: string): boolean {
  const bullet = /^\s*(?:\p{Extended_Pictographic}|[0-9]\uFE0F?\u20E3)/u;
  return text.split('\n').filter((line) => bullet.test(line)).length >= 4;
}

export function runHeuristics(text: string): HeuristicOutcome {
  const body = text.trim();
  if (META_LEAKS.some((re) => re.test(body))) return { hard: 'llm_meta_leak', hints: [] };

  const tags = hashtagCount(body);
  const stuffed = tags >= 5 || (body.match(/@\w{1,15}/g)?.length ?? 0) >= 5;
  // Real token launches also say "airdrop, claim now"; demand a lure, an
  // off-platform contact, and two more independent spam traits.
  const traits = [GUARANTEE.test(body), PUSH.test(body), stuffed].filter(Boolean).length;
  if (LURE.test(body) && OFFSITE.test(body) && traits >= 2) return { hard: 'spam_template', hints: [] };

  const hints: string[] = [];
  if (POSSIBLE_LEAKS.some((re) => re.test(body))) hints.push('possible_llm_meta_leak');
  if (isEmojiList(body)) hints.push('emoji_list_template');
  if (tags >= 5) hints.push('hashtag_stuffing');
  return { hints };
}
