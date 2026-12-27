// Screenshots for the README, at 2x: a made-up timeline with canned verdicts from a
// local server; nothing leaves this machine and no real key or account is involved.
// Usage: npm run build && node scripts/showcase.mjs [another output directory]
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './e2e-harness.mjs';

const KEY = 'synthetic-showcase-key';
const out = fileURLToPath(new URL('../docs/screenshots', import.meta.url));
const copies = process.argv[2];
for (const dir of [out, copies]) if (dir) mkdirSync(dir, { recursive: true });

// `demo_…` handles are shown with more than X's 15 characters, so they cannot belong to anyone.
const POSTS = [
  {
    id: '101', name: '增长笔记', handle: 'demo_growth_notes', time: '12分钟', avatar: ['#7c5cff', '#b69cff'], counts: ['24', '61', '318', '2.1万'],
    text: "AI isn't just changing software. It's quietly rewriting human ambition. Most people aren't ready. Here are 5 brutal truths 👇🚀",
    result: [88, '对仗套路加增长模版引流', ['en_antithesis_cliche', 'en_thread_boi', 'synthetic_hook_cta']],
  },
  {
    id: '102', name: '阿木写代码', handle: 'demo_amu_builds', time: '26分钟', avatar: ['#0f9d8a', '#6fd6c4'], counts: ['7', '3', '42', '1,846'],
    text: '这个 bug 查了一下午，原来是 content script 里直接 fetch 被 CORS 拦了，挪到 service worker 秒好',
    result: [9, '具体细节与自然口吻', []],
  },
  {
    id: '103', name: '产品随想', handle: 'demo_product_memo', time: '41分钟', avatar: ['#e08a1e', '#f7c873'], counts: ['5', '8', '37', '3,204'],
    text: '一方面效率确实提升了，另一方面团队的沟通成本也在上升，总的来说还是要看具体场景和团队规模',
    result: [58, '端水式论述但有少量细节', ['balanced_hedging']],
  },
  {
    id: '104', name: '每日自律', handle: 'demo_daily_quotes', time: '1小时', avatar: ['#d6456b', '#f59ab0'], counts: ['2', '11', '96', '5,730'],
    text: '当然，以下是一条关于自律的推文：真正的自由，来自于自律。', // Recognized locally.
  },
  {
    id: '105', name: '周末去爬山', handle: 'demo_weekend_hike', time: '1小时', avatar: ['#2f7fd6', '#8fc1f5'], counts: ['4', '1', '58', '902'], photo: true,
    text: '早上五点半出发，雾大到看不清路牌，走错一个岔口多绕了两公里，结果正好赶上日出',
    result: [6, '具体经历与自然口吻', []],
  },
  {
    id: '106', name: '小林', handle: 'demo_xiaolin_life', time: '2小时', avatar: ['#5b6875', '#a9b4be'], counts: ['1', '0', '6', '213'],
    text: '哈哈哈确实', // Too short to be scanned.
  },
  {
    id: '107', name: '行业洞察', handle: 'demo_insight_daily', time: '3小时', avatar: ['#1f3b73', '#6d8fd1'], counts: ['13', '29', '174', '1.2万'],
    text: '看完发布会，归根结底，这不仅是一次产品升级，更是对行业底层逻辑的重塑。总结三点核心启示，你怎么看？',
    result: [86, '空洞总结加升华套话', ['zh_ai_cadence', 'zh_empty_summary']],
  },
];

const icon = (d) => `<svg viewBox="0 0 20 20"><path d="${d}"/></svg>`;
const ICONS = ['M3 4h14v10H9l-4 3v-3H3z', 'M4 9V6h11l-3-3M16 11v3H5l3 3', 'M10 16.5 3.8 10a3.8 3.8 0 0 1 6.2-4.3 3.8 3.8 0 0 1 6.2 4.3z', 'M4 16V11M8 16V5M12 16V8M16 16V3'].map(icon);
const PHOTO = `<svg class="photo" data-testid="tweetPhoto" viewBox="0 0 516 200" preserveAspectRatio="xMidYMid slice">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#5877b8"/><stop offset=".6" stop-color="#f3a683"/><stop offset="1" stop-color="#fbd9a5"/></linearGradient></defs>
  <path fill="url(#sky)" d="M0 0h516v200H0z"/><circle cx="350" cy="112" r="24" fill="#fff1cf"/>
  <path fill="#8d86ac" d="m0 140 90-54 80 46 96-66 94 68 70-34 86 42v58H0z"/>
  <path fill="#5a5f86" d="m0 168 120-46 110 42 120-34 166 44v26H0z"/><path fill="#333c5c" d="m0 190 150-26 150 24 216-20v32H0z"/></svg>`;

/** Markup the content script knows from X; the links carry a valid handle, the text the long one. */
const card = (p) => {
  const user = `/${p.handle.slice(0, 15)}`;
  return `<div data-testid="cellInnerDiv"><article data-testid="tweet" role="article">
    <div class="avatar" style="background:linear-gradient(135deg,${p.avatar})">${[...p.name][0]}</div>
    <div class="body">
      <div class="top"><div data-testid="User-Name" class="user"><a href="${user}" role="link"><b>${p.name}</b></a><a href="${user}" role="link">@${p.handle}</a><span>·</span><a href="${user}/status/${p.id}" role="link"><time>${p.time}</time></a></div>
        <div class="top"><button data-testid="caret" aria-label="More"><svg viewBox="0 0 20 20"><g fill="currentColor" stroke="none"><circle cx="4" cy="10" r="1.6"/><circle cx="10" cy="10" r="1.6"/><circle cx="16" cy="10" r="1.6"/></g></svg></button></div></div>
      <div data-testid="tweetText" lang="zh" dir="auto"><span>${p.text}</span></div>${p.photo ? PHOTO : ''}
      <div role="group" class="group">${p.counts.map((n, i) => `<span>${ICONS[i]}${n}</span>`).join('')}</div>
    </div></article></div>`;
};
const PAGE = `<!doctype html><html lang="zh"><head><title>X</title><style>
  body{margin:0;background:#fff;color:#0f1419;font:15px/21px system-ui}a{color:inherit;text-decoration:none}
  main{width:598px;margin:0 auto;border-inline:1px solid #eff3f4}
  article{display:flex;gap:10px;padding:14px 16px 12px;border-bottom:1px solid #eff3f4}
  [data-testid="cellInnerDiv"]:last-child article{border-bottom:0}
  .avatar{flex:none;width:40px;height:40px;border-radius:50%;color:#fff;font:600 17px/40px system-ui;text-align:center}
  .body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
  .top,.user{display:flex;gap:4px}.top{justify-content:space-between}.user,.group,button{color:#536471}.user b{color:#0f1419}
  button{all:unset;color:#536471}svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round;vertical-align:middle}
  .photo{stroke:none;width:100%;height:200px;border-radius:14px;margin-top:8px}
  .group{display:flex;justify-content:space-between;margin-top:8px;font-size:13px}.group span{width:76px;display:flex;align-items:center;gap:5px}
</style></head><body><main role="main">${POSTS.map(card).join('')}</main></body></html>`;

const server = createServer((request, response) => {
  let body = '';
  request.on('data', (c) => (body += c));
  request.on('end', () => {
    response.writeHead(200, { 'content-type': 'application/json' });
    if (request.method === 'GET') return void response.end('{"models":[]}');
    const { posts } = JSON.parse(JSON.parse(body).contents[0].parts[0].text);
    const results = posts.map(({ postId, text }) => {
      const [score, reason, signals] = POSTS.find((p) => p.text === text).result;
      return { postId, score, verdict: 'ai', reason, signals }; // The extension derives the verdict.
    });
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ results }) }] }, finishReason: 'STOP' }] }));
  });
});
await new Promise((r) => server.listen(0, 'localhost', r));

const { context, id, problems, watch, close } = await launch({ deviceScaleFactor: 2, colorScheme: 'light' });

/** Everything a viewer could read, shadow roots and form fields included. */
const visibleText = (page) =>
  page.evaluate(() => {
    const read = (root) =>
      [...root.querySelectorAll('*')].map((el) => [el.value, el.shadowRoot && read(el.shadowRoot)].join(' ')).join(' ') + ` ${root.textContent}`;
    return read(document.body);
  });

async function shoot(page, name, clip) {
  await page.waitForTimeout(300); // Let transitions finish.
  assert.doesNotMatch(await visibleText(page), new RegExp(`localhost|127\\.0\\.0\\.1|mock|HTTP \\d|${KEY}`, 'i'), name);
  const file = `${name}.png`;
  await page.screenshot({ path: join(out, file), clip });
  if (copies) copyFileSync(join(out, file), join(copies, file));
  console.log(`ok  ${file}`);
}

/** Makes the window exactly as tall as `selector`, so that nothing is cut off and nothing scrolls. */
async function fit(page, width, selector) {
  await page.setViewportSize({ width, height: 400 });
  const height = await page.locator(selector).evaluate((el) => Math.ceil(el.getBoundingClientRect().bottom));
  await page.setViewportSize({ width, height });
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), 'no scrollbars');
  return height;
}

try {
  // As installed: Gemini with its defaults and no key.
  const options = await context.newPage();
  watch(options);
  await options.goto(`chrome-extension://${id}/options/index.html`);
  await options.getByRole('radio', { name: 'OpenRouter' }).waitFor();
  await fit(options, 760, 'main');
  await shoot(options, 'options');

  const send = (message) => options.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const gemini = { baseUrl: `http://localhost:${server.address().port}/v1beta`, apiKey: KEY, model: 'gemini-2.5-flash' };
  await send({ type: 'page:settings', patch: { providers: { gemini } } });

  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
  const x = await context.newPage();
  watch(x);
  await x.goto('https://x.com/home');
  const height = await fit(x, 1100, 'main');
  const shield = (post, state) => x.locator(`article[data-xas-post-id="${post}"] [data-xas-host="shield"] .shield[data-state="${state}"]`);
  for (const [post, state] of [['101', 'ai'], ['102', 'human'], ['103', 'uncertain'], ['104', 'ai'], ['105', 'human'], ['106', 'idle'], ['107', 'ai']]) {
    await shield(post, state).waitFor();
  }
  const { x: left, width } = await x.locator('main').boundingBox();
  await shoot(x, 'timeline', { x: left, y: 0, width, height });

  await shield('101', 'ai').click();
  const popover = x.locator('[data-xas-host="popover"]');
  await popover.getByText('重新诊断').waitFor();
  // The first four posts, whole, with the popover reaching past the column.
  const pop = await popover.boundingBox();
  const last = await x.locator('article[data-xas-post-id="104"]').boundingBox();
  const margin = 28;
  await shoot(x, 'timeline-detail', { x: left - margin, y: 0, width: pop.x + pop.width - left + 2 * margin, height: last.y + last.height - 1 });

  const popup = await context.newPage();
  watch(popup);
  await popup.goto(`chrome-extension://${id}/popup/index.html`);
  await popup.getByText('Gemini · gemini-2.5-flash').waitFor();
  assert.equal(await popup.locator('.problem').isVisible(), false);
  await fit(popup, 320, 'main');
  await shoot(popup, 'popup');

  assert.deepEqual(problems, []);
} finally {
  await close();
  server.close();
}
