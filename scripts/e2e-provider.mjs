// Provider settings: presets, custom API protocols, custom headers, model list,
// server errors and the upgrade from v0.1.2, against a mock that requires a
// session header like OpenCode Go does and also speaks Anthropic's protocol.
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
    if (url.startsWith('/claude/')) {
      if (headers['x-api-key'] !== KEY || headers['anthropic-version'] !== '2023-06-01' || headers['anthropic-dangerous-direct-browser-access'] !== 'true') {
        return reply(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      }
      if (url === '/claude/v1/models?limit=1000') return reply(200, { data: [{ id: 'claude-mock', display_name: 'Mock' }], has_more: false });
      const { posts } = JSON.parse(JSON.parse(body).messages[0].content);
      const results = posts.map((p) => ({ postId: p.postId, score: 9, verdict: 'human', reason: 'ok', signals: [] }));
      return reply(200, { content: [{ type: 'text', text: JSON.stringify({ results }) }], stop_reason: 'end_turn' });
    }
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
  const dashboard = () => options.evaluate(() => chrome.runtime.sendMessage({ type: 'page:dashboard' }));
  const stored = async () => (await dashboard()).settings.providers.opencode_go;
  const pick = (name) => options.getByRole('radio', { name, exact: true }).locator('visible=true').check();

  for (const [name, url, preset] of [
    ['OpenAI', 'https://api.openai.com/v1', 'gpt-4.1-mini'],
    ['Anthropic', 'https://api.anthropic.com', 'claude-haiku-4-5'],
    ['DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-chat'],
    ['xAI', 'https://api.x.ai/v1', 'grok-3-mini'],
    ['OpenRouter', 'https://openrouter.ai/api/v1', 'deepseek/deepseek-v4.1-flash'],
    ['Gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'],
  ]) {
    await pick(name);
    assert.deepEqual([await options.locator('#baseUrl').inputValue(), await options.locator('#model').inputValue()], [url, preset]);
  }
  await options.waitForTimeout(300);
  await options.screenshot({ path: join(shots, 'provider-presets.png') });
  step('presets are prefilled');

  await pick('OpenCode Go');
  await options.locator('#apiKey').fill(KEY);
  const names = options.getByLabel('名称', { exact: true });
  const values = options.getByLabel('值', { exact: true });
  assert.equal(await options.locator('#baseUrl').inputValue(), 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(await options.locator('#model').inputValue(), 'deepseek-v4.1-flash-fast');
  assert.equal(await options.locator('#apiKey').inputValue(), KEY);
  assert.equal(await names.inputValue(), 'x-opencode-session');
  const session = await values.inputValue();
  assert.match(session, /^ses_[\da-f-]{36}$/);
  await pick('xAI');
  await pick('OpenCode Go');
  assert.equal(await values.inputValue(), session, 'the session is kept');
  const width = async (field) => (await field.boundingBox()).width;
  assert.ok((await width(values)) > (await width(names)), 'values get the most room');
  assert.deepEqual((await stored()).headers, [], 'the preset is only a draft');
  step('OpenCode Go comes with one session header');

  const offered = options.getByLabel('模型列表');
  /** Leaves the field in between: a browser reports no change when it ends up as it was. */
  const enterKey = async () => {
    for (const key of ['', KEY]) {
      await options.locator('#apiKey').fill(key);
      await options.locator('#apiKey').blur();
    }
  };
  const list = ['deepseek-v4.1-flash-fast', 'mock-a', 'mock-b'];
  await options.locator('#baseUrl').fill(baseUrl);
  await options.locator('#baseUrl').blur();
  await options.waitForTimeout(300);
  assert.equal(requests.length, 0, 'a key entered for another server stays here');
  await enterKey();
  // localhost is granted already, so the list appears without a click and without a status message.
  await offered.waitFor();
  assert.deepEqual(await offered.locator('option').allTextContents(), list);
  assert.equal(await status.textContent(), '');
  assert.deepEqual([requests.length, requests[0].url, requests[0].headers['x-opencode-session']], [1, '/v1/models', session]);
  await options.locator('#baseUrl').fill(baseUrl.replace('localhost', '127.0.0.1'));
  await enterKey();
  await options.waitForTimeout(300);
  assert.equal(requests.length, 1, 'nothing is sent to a host without access');
  assert.equal(await status.textContent(), '');
  await options.locator('#baseUrl').fill(baseUrl);
  await click('刷新模型');
  await says('3 个模型');
  step('model list loads by itself where access is granted');

  await options.getByRole('group', { name: '自定义请求头' }).getByRole('button', { name: '添加' }).click();
  await names.nth(1).fill('Content-Type');
  await values.nth(1).fill('text/plain');
  requests.length = 0;
  await click('测试连接');
  await says('不可自定义：Content-Type');
  assert.equal(requests.length, 0);
  await names.nth(1).fill('X-Team');
  await values.nth(1).fill('shield');
  await values.nth(1).blur();
  // Leaving an edited header reloads the model list.
  for (let i = 0; i < 100 && requests.at(-1)?.headers['x-team'] !== 'shield'; i++) await options.waitForTimeout(20);
  assert.deepEqual([requests.at(-1)?.url, requests.at(-1)?.headers['x-team']], ['/v1/models', 'shield']);
  requests.length = 0;
  await click('测试连接');
  await says('连接成功');
  assert.deepEqual(requests.map((r) => r.url), ['/v1/chat/completions']);
  assert.equal(requests[0].headers['x-opencode-session'], session);
  assert.equal(requests[0].headers['x-team'], 'shield');
  assert.equal(requests[0].headers['content-type'], 'application/json');
  assert.equal(requests[0].headers.authorization, `Bearer ${KEY}`);
  step('custom headers reach the server; a reserved one is refused');

  await click('刷新模型');
  await says('3 个模型');
  assert.equal(await offered.inputValue(), 'deepseek-v4.1-flash-fast');
  await offered.selectOption('mock-b');
  assert.equal(await options.locator('#model').inputValue(), 'mock-b');
  await options.screenshot({ path: join(shots, 'provider-light.png') });
  step('model list is refreshed and offered');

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
  assert.deepEqual(await options.locator('.headers .name').evaluateAll((all) => all.map((el) => el.value)), ['X-Team'], 'a removed session stays removed');
  await options.getByRole('radiogroup', { name: 'Provider type', exact: true }).waitFor();
  await options.getByText('中文', { exact: true }).click();

  broke = true;
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: xPage() }));
  const x = await context.newPage();
  watch(x);
  await x.goto('https://x.com/home');
  await x.locator('article[data-xas-post-id="105"] [data-xas-host="shield"] button').click();
  const failed = x.locator('article[data-xas-post-id="105"] .shield[data-state="error"]');
  await failed.waitFor();
  assert.equal(await failed.getAttribute('title'), '诊断失败 · 请求被拒绝 · HTTP 402 · Insufficient balance ([redacted])');
  await x.screenshot({ path: join(shots, 'shield-error.png') });
  const popup = await context.newPage();
  watch(popup);
  await popup.setViewportSize({ width: 320, height: 380 });
  await popup.goto(`chrome-extension://${id}/popup/index.html`);
  await popup.getByText('HTTP 402 · Insufficient balance ([redacted])').waitFor();
  await popup.screenshot({ path: join(shots, 'popup-error.png') });
  step('server error is shown on the shield and in the popup');

  broke = false;
  await options.bringToFront();
  await pick('自定义 API');
  await pick('Anthropic');
  assert.equal(await options.locator('#baseUrl').inputValue(), '');
  await options.locator('#baseUrl').fill(baseUrl.replace('/v1/chat/completions', '/claude'));
  await options.locator('#apiKey').fill(KEY);
  await options.locator('#model').focus();
  await offered.waitFor();
  assert.deepEqual(await offered.locator('option').allTextContents(), ['claude-mock']);
  assert.equal(await options.locator('#model').inputValue(), '', 'loading never fills in the model');
  await offered.selectOption('claude-mock');
  await click('测试连接');
  await says('连接成功');
  await click('保存');
  await says('已保存');
  assert.equal((await dashboard()).settings.activeProvider, 'custom_anthropic');
  await options.screenshot({ path: join(shots, 'provider-custom.png') });
  await popup.reload();
  await popup.getByText('自定义 API · claude-mock').waitFor();
  step('Custom API speaks the Anthropic protocol');

  // What v0.1.2 stored, read by a freshly started worker.
  const old = {
    baseUrl, apiKey: KEY, model: 'mock-a',
    headers: [{ name: 'x-opencode-session', value: session }, { name: 'X-Team', value: 'shield' }],
  };
  await options.evaluate((openai_compatible) => chrome.storage.local.set({
    settings: {
      enabled: true, autoScan: true, mode: 'badge', threshold: 80, rubricVersion: 2, reasonLang: 'zh', escalationEnabled: true, escalationThreshold: 3,
      activeProvider: 'openai_compatible',
      providers: {
        gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'test-gemini', model: 'gemini-2.5-flash' },
        openai_compatible,
        custom_api: { baseUrl: 'https://h.example.com/v1/diagnose', apiKey: '', model: '' },
      },
    },
  }), old);
  const cdp = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await cdp.send('Target.getTargets');
  await cdp.send('Target.closeTarget', { targetId: targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id)).targetId });
  await options.waitForTimeout(500);
  await options.reload();
  await options.getByRole('radio', { name: '自定义 API' }).waitFor();
  const { settings } = await dashboard();
  assert.deepEqual([settings.activeProvider, settings.threshold, settings.providers.openai_compatible], ['openai_compatible', 80, old]);
  assert.equal(settings.providers.gemini.apiKey, 'test-gemini');
  assert.equal(settings.providers.custom_api.baseUrl, 'https://h.example.com/v1/diagnose');
  assert.ok(await options.getByRole('radio', { name: 'OpenAI', exact: true }).locator('visible=true').isChecked());
  assert.equal(await values.first().inputValue(), session);
  await offered.waitFor();
  await click('测试连接');
  await says('连接成功');
  await options.screenshot({ path: join(shots, 'provider-migrated.png') });
  step('v0.1.2 settings go on working after the upgrade');

  assert.deepEqual(problems, []);
  step('no page errors or warnings');
} catch (e) {
  console.error('FAILED', e, problems);
  process.exitCode = 1;
} finally {
  await close();
  server.close();
}
