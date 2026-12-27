import { describe, expect, it } from 'vitest';
import { configProblem } from '../src/providers/config';
import { checkHeaders, requestHeaders } from '../src/providers/headers';
import { withSession } from '../src/providers/presets';
import { defaultSettings, normalizeSettings } from '../src/shared/settings';
import type { CustomHeader, ProviderConfig } from '../src/shared/types';

const h = (name: string, value: string): CustomHeader => ({ name, value });
const kinds = (...rows: unknown[]) => checkHeaders(rows).issues.map((i) => i.kind);
const config = (over: Partial<ProviderConfig> = {}): ProviderConfig => ({ baseUrl: 'https://o.test/v1', apiKey: 'k', model: 'm', ...over });

describe('checkHeaders', () => {
  it('trims, and ignores blank rows', () => {
    expect(checkHeaders([h(' X-A ', ' 1 '), h('', ' '), h("!#$%&'*+.^_`|~9-z", 'é')])).toEqual({
      headers: [h('X-A', '1'), h("!#$%&'*+.^_`|~9-z", 'é')],
      issues: [],
    });
    expect(checkHeaders(undefined)).toEqual({ headers: [], issues: [] });
  });

  it.each(['X A', 'X:A', 'X\r\nEvil', 'X(1)', '名', ''])('rejects the name %j', (name) => expect(kinds(h(name, '1'))).toEqual(['name']));

  it.each(['a\r\nX-Evil: 1', 'a\nb', 'a\rb', 'a\0b', 'a\x7Fb', 'a\tb', '值', ''])('rejects the value %j', (value) =>
    expect(kinds(h('X-A', value))).toEqual(['value']),
  );

  it.each(['content-type', 'Content-Length', 'HOST', 'Cookie', 'Connection', 'Transfer-Encoding', 'Sec-Fetch-Site', 'Proxy-Authorization'])(
    'reserves %s',
    (name) => expect(kinds(h(name, '1'))).toEqual(['reserved']),
  );

  it('keeps the first of two equal names and says which row is wrong', () => {
    expect(checkHeaders([h('X-A', '1'), h('', ''), h('x-a', '2')])).toEqual({
      headers: [h('X-A', '1')],
      issues: [{ index: 2, name: 'x-a', kind: 'duplicate' }],
    });
  });

  it('survives anything a message may contain', () => {
    for (const raw of ['x', 7, {}, { length: 1 }]) expect(checkHeaders(raw)).toMatchObject({ headers: [], issues: [{}] });
    expect(checkHeaders([null, 3, {}, []])).toEqual({ headers: [], issues: [] });
    expect(kinds({ name: ['X'], value: '1' }, { name: 'X', value: {} })).toEqual(['name', 'value']);
  });
});

describe('requestHeaders', () => {
  it('lets the API key win over a custom Authorization header, in any case', () => {
    const headers = [h('authorization', 'Basic abc'), h('X-A', '1')];
    expect(requestHeaders(config({ headers }))).toEqual({ Authorization: 'Bearer k', 'X-A': '1' });
    expect(requestHeaders(config({ headers, apiKey: '' }))).toEqual({ authorization: 'Basic abc', 'X-A': '1' });
  });

  it.each(['x-api-key', 'x-goog-api-key'] as const)('puts the key in %s, once, and lets no custom header replace it', (auth) => {
    const headers = [h(auth.toUpperCase(), 'mine'), h('Authorization', 'Bearer proxy'), h('Anthropic-Version', '1999-01-01')];
    expect(requestHeaders(config({ headers }), auth, { 'anthropic-version': 'v' })).toEqual({
      Authorization: 'Bearer proxy', 'anthropic-version': 'v', [auth]: 'k',
    });
    expect(requestHeaders(config({ headers: headers.slice(0, 1), apiKey: '' }), auth)).toEqual({ [auth.toUpperCase()]: 'mine' });
  });

  it('never passes on an invalid or reserved header', () => {
    expect(requestHeaders(config({ apiKey: '', headers: [h('Content-Type', 'x'), h('X-A', 'a\r\nb')] }))).toEqual({});
  });
});

describe('settings', () => {
  const openai = (stored: object) => normalizeSettings({ providers: { openai_compatible: stored } }).providers.openai_compatible!;

  it('starts out without headers', () => {
    expect(defaultSettings().providers.openai_compatible).toEqual({ baseUrl: '', apiKey: '', model: '', headers: [] });
    expect(defaultSettings().providers.gemini).not.toHaveProperty('headers');
  });

  it('keeps what v0.1.0 stored', () => {
    const old = { baseUrl: 'https://api.openai.com/v1', apiKey: 'k', model: 'gpt-4o-mini' };
    expect(openai(old)).toEqual({ ...old, headers: [] });
  });

  it('stores valid headers only, and only where they are supported', () => {
    expect(openai({ headers: [h(' X-A ', '1'), h('Host', 'x'), h('X-B', 'a\nb'), h('x-a', '2')] }).headers).toEqual([h('X-A', '1')]);
    expect(normalizeSettings({ providers: { gemini: { headers: [h('X-A', '1')] } } }).providers.gemini).not.toHaveProperty('headers');
  });
});

describe('configProblem', () => {
  const problem = (over: Partial<ProviderConfig>) => configProblem('openai_compatible', config(over));

  it('accepts a custom Authorization header in place of a key', () => {
    expect(problem({ apiKey: '', headers: [h('X-A', '1')] })).toBe('noApiKey');
    expect(problem({ apiKey: '', headers: [h('Authorization', 'Basic abc')] })).toBeNull();
  });
  it('reports headers that cannot be sent', () => {
    expect(problem({ headers: [h('X-A', 'a\r\nb')] })).toBe('invalidHeader');
    expect(problem({ headers: 'x' as never })).toBe('invalidHeader');
  });
  it('recognizes a key that fetch would refuse', () => {
    expect(problem({ apiKey: 'sk-test-…' })).toBe('authFailed');
  });
});

describe('session header', () => {
  const SESSION = expect.stringMatching(/^ses_[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/) as never;

  it('is added for OpenCode Go only, keeping everything else', () => {
    const before = config({ apiKey: 'mine', headers: [h('X-A', '1')] });
    expect(withSession('opencode_go', before)).toEqual({ ...before, headers: [h('X-A', '1'), h('x-opencode-session', SESSION)] });
    expect(before.headers).toHaveLength(1);
    expect(withSession('openai_compatible', before)).toBe(before);
  });

  it('is never renewed', () => {
    const own = config({ headers: [h(' X-Opencode-Session', 'mine')] });
    expect(withSession('opencode_go', own)).toBe(own);
    const generated = withSession('opencode_go', config());
    expect(withSession('opencode_go', generated)).toBe(generated);
  });
});
