// Walks through the main flows on a stand-in x.com timeline with a mock
// OpenAI-compatible server.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { launch, shots } from './e2e-harness.mjs';
import { xPage } from './e2e-page.mjs';

const KEY = 'sk-e2e-secret';

const VERDICTS = [
  [/isn't just/, 88, '对仗套路加增长模版引流', ['en_antithesis_cliche', 'en_thread_boi', 'synthetic_hook_cta']],
  [/归根结底/, 86, '空洞总结加升华套话', ['zh_ai_cadence', 'zh_empty_summary']],
  [/一方面/, 58, '端水式论述但有少量细节', ['balanced_hedging']],
];
const calls = [];
let failWith = 0;
const server = createServer((request, response) => {
  // No CORS headers: only real host access gets through.
  let body = '';
  request.on('data', (c) => (body += c));
  request.on('end', () => {
    const { posts } = JSON.parse(JSON.parse(body).messages[1].content);
    // The model sees batch-local numbers; authors identify the posts here.
    assert.deepEqual(posts.map((p) => p.postId), posts.map((_, i) => String(i + 1)));
    calls.push({ ids: posts.map((p) => p.authorHandle), auth: request.headers.authorization });
    if (failWith) return void response.writeHead(failWith).end('{}');
    const results = posts.map((p) => {
      const [, score, reason, signals] = VERDICTS.find(([re]) => re.test(p.text)) ?? [0, 9, '具体细节与自然口吻', []];
      // A number, as some models answer.
      return { postId: Number(p.postId), score, verdict: 'ai', reason, signals };
    });
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results }) } }] }));
    }, 150);
  });
});
await new Promise((r) => server.listen(0, 'localhost', r));
const baseUrl = `http://localhost:${server.address().port}/v1`;

const { context, id, problems, watch, step, close } = await launch();

try {
  step(`extension loaded, worker running (${id})`);

  await context.route('https://x.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      headers: { 'content-security-policy': "default-src 'self'; style-src 'self' 'nonce-t'; script-src 'nonce-t'; connect-src 'self'; img-src data:" },
      body: xPage(),
    }),
  );
  const options = await context.newPage();
  watch(options);
  await options.goto(`chrome-extension://${id}/options/index.html`);
  const send = (message) => options.evaluate((m) => chrome.runtime.sendMessage(m), message);
  // Polled from here: waitForFunction takes the promise of an async predicate for a truthy result.
  const dashboardWhere = async (ok) => {
    for (let i = 0; i < 50; i++) {
      if (ok(await send({ type: 'page:dashboard' }))) return;
      await options.waitForTimeout(200);
    }
    throw new Error(`dashboard never matched ${ok}`);
  };
  const before = await send({ type: 'page:dashboard' });
  assert.deepEqual(
    [before.settings.mode, before.settings.threshold, before.settings.activeProvider, before.problem],
    ['badge', 65, 'gemini', 'noApiKey'],
  );
  const config = { baseUrl, apiKey: KEY, model: 'mock-model' };
  await send({ type: 'page:settings', patch: { activeProvider: 'openai_compatible', providers: { openai_compatible: config } } });
  const health = await send({ type: 'page:testProvider', providerId: 'openai_compatible', config });
  assert.equal(health.ok, true, JSON.stringify(health));
  step('defaults correct, provider configured, connection test passed');

  const x = await context.newPage();
  watch(x);
  await x.goto('https://x.com/home');
  const card = (post) => x.locator(`article[data-xas-post-id="${post}"]`);
  const shield = (post, state = '') => card(post).locator(`[data-xas-host="shield"] .shield${state && `[data-state="${state}"]`}`);
  /** Waits for a state, then checks the tooltip and the accessible name. */
  const shows = async (post, state, label) => {
    await shield(post, state).waitFor();
    for (const name of ['title', 'aria-label']) assert.ok((await shield(post).getAttribute(name)).startsWith(label), `${post}: ${label}`);
  };
  await shows('101', 'ai', 'AI 88% · 对仗套路加增长模版引流');
  await shows('103', 'uncertain', '疑似 AI 58% · 端水式论述但有少量细节');
  await shows('102', 'human', '真人 · AI 9%');
  await shows('104', 'ai', 'AI 96% · 包含模型回复提示词痕迹');
  await shows('105', 'idle', '手动诊断');
  // Nothing but the shield is added in badge mode, and it has no text.
  const added = await x.evaluate(() =>
    [...document.querySelectorAll('[data-xas-host]')].map((el) => [el.dataset.xasHost, el.shadowRoot.querySelector('button').textContent]),
  );
  assert.deepEqual(added, Array(6).fill(['shield', '']));
  const colours = await x.evaluate(() =>
    ['101', '102', '103', '105'].map((id) => getComputedStyle(document.querySelector(`article[data-xas-post-id="${id}"] [data-xas-host="shield"]`).shadowRoot.querySelector('.shield')).color),
  );
  assert.equal(new Set(colours).size, 4, `each state has its colour: ${colours}`);
  const sentIds = calls.slice(1).flatMap((c) => c.ids);
  assert.equal(new Set(sentIds).size, sentIds.length, 'no post sent twice');
  assert.ok(!sentIds.includes('copy_paste') && !sentIds.includes('friend'), 'local results cost no calls');
  assert.ok(calls.every((c) => c.auth === `Bearer ${KEY}`));
  step(`shields show each verdict, no inline badge; ${sentIds.length} posts in ${calls.length - 1} batch(es)`);

  for (const theme of ['light', 'dim', 'dark']) {
    await x.evaluate((t) => window.setTheme(t), theme);
    await x.waitForFunction((t) => document.documentElement.dataset.xasTheme === t, theme);
    await x.screenshot({ path: join(shots, `badge-${theme}.png`) });
  }
  await shield('101').click();
  const popover = x.locator('[data-xas-host="popover"]');
  await popover.getByText('重新诊断').waitFor();
  await popover.getByText('自定义 API').waitFor();
  await popover.getByText('对仗套路加增长模版引流').waitFor();
  assert.equal(x.url(), 'https://x.com/home', 'click did not open the post');
  await x.screenshot({ path: join(shots, 'popover-dark.png') });
  await x.evaluate(() => window.setTheme('light'));
  await x.waitForFunction(() => document.documentElement.dataset.xasTheme === 'light');
  await x.screenshot({ path: join(shots, 'popover-light.png') });
  await x.keyboard.press('Escape');
  step('themes and details popover');

  const n = calls.length;
  await shield('105').focus();
  await x.keyboard.press('Enter');
  await shows('105', 'human', '真人 · AI 9%');
  const focused = () => x.evaluate(() => document.activeElement?.shadowRoot?.activeElement?.dataset.state);
  assert.equal(await focused(), 'human', 'the shield keeps the keyboard focus');
  assert.deepEqual(calls[n].ids, ['friend']);
  step('manual diagnosis of a skipped post');

  await send({ type: 'page:settings', patch: { mode: 'fold' } });
  await x.locator('[data-xas-host="bar"]').first().waitFor();
  await x.screenshot({ path: join(shots, 'fold.png') });
  await x.locator('article[data-xas-post-id="101"]').getByText('展开原文').click();
  await card('101').getByText('收起').waitFor();
  await shows('101', 'ai', 'AI 88%');
  await x.screenshot({ path: join(shots, 'expanded.png') });
  await card('101').getByText('收起').click();
  await card('101').getByText('展开原文').click();
  await send({ type: 'page:settings', patch: { mode: 'hide' } });
  await x.locator('article[data-xas-post-id="101"]').waitFor({ state: 'hidden' });
  await x.screenshot({ path: join(shots, 'hide.png') });
  await send({ type: 'page:settings', patch: { mode: 'badge' } });
  await card('101').waitFor({ state: 'visible' });
  assert.equal(await card('101').getByText('收起').count(), 0, 'no collapse link in badge mode');
  step('fold, expand, collapse and hide apply live');

  await send({ type: 'page:account', action: 'block', handle: 'growth_guru' });
  await send({ type: 'page:account', action: 'whitelist', handle: 'pm_notes' });
  await shows('101', 'blocked', '屏蔽列表');
  await shows('103', 'trusted', '白名单');
  await x.screenshot({ path: join(shots, 'lists.png') });
  await send({ type: 'page:account', action: 'unblock', handle: 'growth_guru' });
  await send({ type: 'page:account', action: 'unwhitelist', handle: 'pm_notes' });
  await shield('101', 'ai').waitFor();
  step('listed accounts have shields of their own');

  const settled = calls.length;
  await x.reload();
  await shield('101', 'ai').waitFor();
  await x.waitForTimeout(800);
  assert.equal(calls.length, settled, 'reload is served from cache');
  const d = await send({ type: 'page:dashboard' });
  assert.ok(d.stats.cacheHits >= 4 && d.stats.flagged >= 3 && d.stats.scanned >= 6, JSON.stringify(d.stats));
  step(`cache survives reload ${JSON.stringify(d.stats)}`);

  await send({ type: 'page:account', action: 'block', handle: 'spammer' });
  await send({ type: 'page:settings', patch: { mode: 'hide' } });
  await x.evaluate(() => window.addSpammer('701'));
  await dashboardWhere((now) => now.stats.flagged === d.stats.flagged + 1);
  assert.equal(await x.locator('article[data-xas-post-id="701"]').isVisible(), false);
  assert.equal((await send({ type: 'page:dashboard' })).stats.scanned, d.stats.scanned + 1);
  await send({ type: 'page:settings', patch: { mode: 'badge' } });
  step('blocklisted post hidden from the start is counted');

  await x.evaluate(() => window.openDialog());
  await shield('801', 'human').waitFor();
  await x.evaluate(() => window.closeDialog());
  step('post in a dialog outside main is diagnosed');

  // The mock server listens here too, so a request that slipped through would be recorded.
  const denied = { ...config, baseUrl: baseUrl.replace('localhost', '127.0.0.1') };
  const beforeDenied = calls.length;
  await send({ type: 'page:settings', patch: { providers: { openai_compatible: denied } } });
  assert.equal((await send({ type: 'page:dashboard' })).problem, 'permission');
  assert.equal((await send({ type: 'page:testProvider', providerId: 'openai_compatible', config: denied })).errorCode, 'permission');
  await x.locator('article[data-xas-post-id="105"] [data-xas-host="shield"] button').click();
  assert.equal(calls.length, beforeDenied);
  await send({ type: 'page:settings', patch: { providers: { openai_compatible: config } } });
  assert.equal((await send({ type: 'page:dashboard' })).problem, undefined);
  await x.keyboard.press('Escape');
  step('ungranted host is reported, not requested');

  const beforeScroll = calls.length;
  // 60 rows recycled through a small pool of nodes while scrolling.
  await x.evaluate(() => window.startVirtualList());
  for (let i = 0; i < 12; i++) {
    await x.mouse.wheel(0, 700);
    await x.waitForTimeout(180);
  }
  await x.waitForTimeout(1200);
  const mismatches = await x.evaluate(() =>
    [...document.querySelectorAll('article')].filter((a) => {
      const href = a.querySelector('a[href*="/status/"]').getAttribute('href');
      const hosts = a.querySelectorAll('[data-xas-host]');
      const state = hosts[0]?.shadowRoot.querySelector('.shield')?.dataset.state;
      const slop = a.querySelector('[data-testid="tweetText"]').textContent.includes("isn't just");
      return a.dataset.xasPostId !== href.split('/').pop() || hosts.length !== 1 || state !== (slop ? 'ai' : 'human');
    }).length,
  );
  assert.equal(mismatches, 0, 'every recycled node shows its own verdict');
  const all = calls.flatMap((c) => c.ids).filter((p) => p !== 'test');
  assert.equal(new Set(all).size, all.length, 'no duplicate requests while scrolling');
  assert.ok(calls.every((c) => c.ids.length <= 8));
  step(`recycled timeline consistent, batch sizes ${calls.slice(beforeScroll).map((c) => c.ids.length)}`);

  failWith = 401;
  await x.goto('https://x.com/home?fresh=1');
  await x.evaluate(() => window.addFreshPosts());
  await dashboardWhere((now) => now.problem === 'authFailed');
  step('invalid key surfaces as a popup status');

  const popup = await context.newPage();
  watch(popup);
  await popup.setViewportSize({ width: 320, height: 360 });
  await popup.goto(`chrome-extension://${id}/popup/index.html`);
  await popup.getByText('API Key 无效').waitFor();
  await popup.screenshot({ path: join(shots, 'popup-light.png') });
  await popup.emulateMedia({ colorScheme: 'dark' });
  await popup.waitForTimeout(300); // let colour transitions finish
  await popup.screenshot({ path: join(shots, 'popup-dark.png') });
  assert.equal(await popup.evaluate(() => document.documentElement.scrollWidth), 320);

  await options.bringToFront();
  await options.getByRole('tab', { name: '白名单' }).click();
  await options.getByPlaceholder('输入 @handle').fill('not a handle');
  await options.getByRole('button', { name: '添加' }).click();
  await options.getByText('账号格式无效').waitFor();
  await options.getByPlaceholder('输入 @handle').fill('@Friend_1');
  await options.keyboard.press('Enter');
  await options.getByText('@friend_1').waitFor();
  assert.equal(await options.locator('#apiKey').getAttribute('type'), 'password');
  await options.screenshot({ path: join(shots, 'options-light.png'), fullPage: true });
  await options.emulateMedia({ colorScheme: 'dark' });
  await options.waitForTimeout(300);
  await options.screenshot({ path: join(shots, 'options-dark.png'), fullPage: true });
  await options.locator('#apiKey').fill('gemini-key');
  await options.getByRole('button', { name: '保存' }).click();
  await options.getByText('已保存').waitFor();
  const after = await send({ type: 'page:dashboard' });
  assert.deepEqual([after.settings.activeProvider, after.problem], ['gemini', undefined]);
  step('popup and options');

  assert.ok(!(await x.content()).includes(KEY), 'key absent from page');
  const cdp = await context.newCDPSession(x);
  const worlds = [];
  cdp.on('Runtime.executionContextCreated', (e) => worlds.push(e.context));
  await cdp.send('Runtime.enable');
  const isolated = worlds.find((w) => w.origin === `chrome-extension://${id}`);
  const probe = async (expression) =>
    (await cdp.send('Runtime.evaluate', { contextId: isolated.id, awaitPromise: true, returnByValue: true, expression })).result.value;
  assert.match(await probe(`chrome.storage.local.get(null).then((v) => 'LEAK ' + JSON.stringify(v), (e) => 'denied')`), /^denied$/);
  const forged = await probe(`chrome.runtime.sendMessage({ type: 'page:dashboard' }).then((v) => JSON.stringify(v ?? null), () => 'null')`);
  assert.ok(!forged || forged === 'null', 'content script cannot use page messages');
  step('API key unreachable from the content script');

  assert.deepEqual(problems, []);
  step('no page errors, warnings or CSP violations');
} catch (e) {
  console.error('FAILED', e, problems);
  process.exitCode = 1;
} finally {
  await close();
  server.close();
}
