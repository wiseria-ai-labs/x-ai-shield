// Provider settings: preset, custom headers, model list and server errors,
// against a mock that requires a session header like OpenCode Go does.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { launch, shots } from './e2e-harness.mjs';
import { xPage } from './e2e-page.mjs';

const KEY = 'sk-test-e2e-provider';
const requests = [];
let broke = false;
const server = createServer((request, response) => {
  let body = '';
  request.on('data', (c) => (body += c));
  request.on('end', () => {
    const { headers, url } = request;
    requests.push({ url, headers });
    const reply = (status, data) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    if (!headers['x-opencode-session']) {
      return reply(400, { type: 'error', error: { type: 'MissingSessionID', message: `<b>Session</b> required for ${headers.authorization}` } });
    }
    if (broke) return reply(402, { error: { message: `Insufficient balance (${headers['x-opencode-session']})` } });
    if (url === '/v1/models') return reply(200, { data: ['mock-b', 'mock-a', 'deepseek-v4.1-flash-fast', 'mock-a'].map((id) => ({ id })) });
    const { posts } = JSON.parse(JSON.parse(body).messages[1].content);
    const results = posts.map((p) => ({ postId: p.postId, score: 9, verdict: 'human', reason: 'ok', signals: [] }));
    reply(200, { choices: [{ message: { content: JSON.stringify({ results }) } }] });
  });
});
await new Promise((r) => server.listen(0, 'localhost', r));
const baseUrl = `http://localhost:${server.address().port}/v1/chat/completions`;

const { context, id, problems, watch, step, close } = await launch();
try {
  const options = await context.newPage();
  watch(options);
  await options.goto(`chrome-extension://${id}/options/index.html`);
  const click = (name) => options.getByRole('button', { name, exact: true }).click();
  const status = options.locator('.actions .status');
  const says = (text) => status.getByText(text).waitFor();
  const stored = async () =>
    (await options.evaluate(() => chrome.runtime.sendMessage({ type: 'page:dashboard' }))).settings.providers.openai_compatible;

  await options.getByText('OpenAI 兼容').click();
  assert.equal(await options.locator('#model').inputValue(), 'deepseek-v4.1-flash-fast');
  await options.locator('#model').fill('something-else');
  await options.locator('#apiKey').fill(KEY);
  await click('OpenCode Go');
  const names = options.getByLabel('名称', { exact: true });
  const values = options.getByLabel('值', { exact: true });
  assert.equal(await options.locator('#baseUrl').inputValue(), 'https://opencode.ai/inference/go/openai/v1/chat/completions');
  assert.equal(await options.locator('#model').inputValue(), 'deepseek-v4.1-flash-fast');
  assert.equal(await options.locator('#apiKey').inputValue(), KEY);
  assert.equal(await names.inputValue(), 'x-opencode-session');
  const session = await values.inputValue();
  assert.match(session, /^ses_[\da-f-]{36}$/);
  const width = async (field) => (await field.boundingBox()).width;
  assert.ok((await width(values)) > (await width(names)), 'values get the most room');
  assert.deepEqual((await stored()).headers, [], 'the preset is only a draft');
  step('OpenCode Go preset fills the draft');

  await options.locator('#baseUrl').fill(baseUrl);
  await options.getByRole('group', { name: '自定义请求头' }).getByRole('button', { name: '添加' }).click();
  await names.nth(1).fill('Content-Type');
  await values.nth(1).fill('text/plain');
  await click('测试连接');
  await says('不可自定义：Content-Type');
  assert.equal(requests.length, 0);
  await names.nth(1).fill('X-Team');
  await values.nth(1).fill('shield');
  await click('测试连接');
  await says('连接成功');
  assert.equal(requests[0].headers['x-opencode-session'], session);
  assert.equal(requests[0].headers['x-team'], 'shield');
  assert.equal(requests[0].headers['content-type'], 'application/json');
  assert.equal(requests[0].headers.authorization, `Bearer ${KEY}`);
  step('custom headers reach the server; a reserved one is refused');

  await click('探测模型');
  await says('3 个模型');
  assert.deepEqual([requests[1].url, requests[1].headers['x-opencode-session']], ['/v1/models', session]);
  const list = options.getByLabel('模型列表');
  assert.deepEqual(await list.locator('option').allTextContents(), ['deepseek-v4.1-flash-fast', 'mock-a', 'mock-b']);
  assert.equal(await list.inputValue(), 'deepseek-v4.1-flash-fast');
  await list.selectOption('mock-b');
  assert.equal(await options.locator('#model').inputValue(), 'mock-b');
  await options.screenshot({ path: join(shots, 'provider-light.png') });
  step('model list is fetched and offered');

  await click('保存');
  await says('已保存');
  assert.deepEqual(await stored(), {
    baseUrl, apiKey: KEY, model: 'mock-b',
    headers: [{ name: 'x-opencode-session', value: session }, { name: 'X-Team', value: 'shield' }],
  });

  await options.getByRole('group', { name: '自定义请求头' }).getByRole('button', { name: '移除' }).first().click();
  await click('测试连接');
  await says('HTTP 400 · MissingSessionID: <b>Session</b> required for [redacted]');
  assert.equal(await status.locator('b').count(), 0, 'server text is not markup');
  assert.ok(!(await status.textContent()).includes(KEY));
  await options.emulateMedia({ colorScheme: 'dark' });
  await options.waitForTimeout(300);
  await options.screenshot({ path: join(shots, 'provider-error-dark.png') });
  step('server error is shown in Options, as text and without the key');

  await options.getByText('English').click();
  await options.getByText('Custom headers').waitFor();
  await options.waitForTimeout(300);
  await options.screenshot({ path: join(shots, 'provider-en.png') });
  await options.getByText('中文', { exact: true }).click();

  broke = true;
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: xPage() }));
  const x = await context.newPage();
  watch(x);
  await x.goto('https://x.com/home');
  await x.locator('article[data-xas-post-id="105"] [data-xas-host="shield"] button').click();
  const chip = x.locator('article[data-xas-post-id="105"] [data-xas-host="chip"] .chip');
  await chip.getByText('诊断失败').waitFor();
  assert.equal(await chip.getAttribute('title'), '请求被拒绝 · HTTP 402 · Insufficient balance ([redacted])');
  assert.equal(await chip.textContent(), '诊断失败请求被拒绝');
  const popup = await context.newPage();
  watch(popup);
  await popup.setViewportSize({ width: 320, height: 380 });
  await popup.goto(`chrome-extension://${id}/popup/index.html`);
  await popup.getByText('HTTP 402 · Insufficient balance ([redacted])').waitFor();
  await popup.screenshot({ path: join(shots, 'popup-error.png') });
  step('server error is shown on the badge and in the popup');

  assert.deepEqual(problems, []);
  step('no page errors or warnings');
} catch (e) {
  console.error('FAILED', e, problems);
  process.exitCode = 1;
} finally {
  await close();
  server.close();
}
