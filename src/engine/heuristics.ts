export interface HeuristicOutcome {
  /** Set only for near-certain matches. */
  hard?: 'llm_meta_leak' | 'spam_template';
  /** Weak cues forwarded to the classifier, never decisive alone. */
  hints: string[];
}

// Leaks count only at the start of the post or of a sentence and never behind a
// quote mark: people also mock these phrases ("why does it say 'As an AI...'").
const SENTENCE = String.raw`(?:^|[\n.!?。！？]\s*)`;
const META_LEAKS: RegExp[] = [
  // "As an AI model engineer" / "作为大模型从业者" are people, hence the strict right-hand side.
  new RegExp(SENTENCE + String.raw`as an ai (?:language model\b(?!\s+(?:\w+er|\w+or|expert|startup|company)\b)|(?:model|assistant)\s*(?:,|i\b))`, 'i'),
  new RegExp(SENTENCE + String.raw`作为(?:一个|一名|一款)?\s*(?:人工智能|AI|大)\s*(?:语言)?大?(?:模型|助手)?\s*[，,]\s*(?:我|很抱歉|抱歉|无法)`, 'i'),
  /^(?:sure|certainly|of course|absolutely)(?: thing)?\s*[!,.:]\s*here(?:'|’)?s? (?:is |are )?(?:an?|your|the|some|\d+) (?:[\w-]+ ){0,4}?(?:tweets?|x posts?|twitter (?:post|thread)s?)\b/i,
  /^(?:sure|certainly|of course|absolutely)(?: thing)?\s*[!,.:]\s*here(?:'|’)?s? (?:is |are )?(?:an?|your|the|some|\d+) [^\n:.!?]{0,60}?\b(?:post|thread|caption|reply|version|rewrite)s?\b[^\n:.!?]{0,40}:/i,
  /^here(?:'|’)?s?(?: is)? (?:an?|the|your) (?:rewritten|revised|polished|reworded|improved)\b[^\n]{0,30}\b(?:tweet|post|version|text|caption)\b/i,
  /^(?:当然(?:可以)?|好的|没问题)\s*[，,！!。：:]?\s*(?:以下|下面|这)(?:是|为)[^\n。]{0,16}?(?:推文|帖子|文案|版本|改写|润色)/,
  /^以下(?:是|为)(?:您|你|为您|为你)?[^\n。]{0,8}(?:改写|润色|优化)后?的(?:推文|帖子|文案|版本|内容)/,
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
  if (isEmojiList(body)) hints.push('emoji_list_template');
  if (tags >= 5) hints.push('hashtag_stuffing');
  return { hints };
}
