import { describe, expect, it } from 'vitest';
import { errorDetail, sanitizeDetail } from '../src/providers/detail';

const read = (body: unknown, ...secrets: string[]) =>
  errorDetail(typeof body === 'string' ? body : JSON.stringify(body), secrets);

describe('errorDetail', () => {
  it.each<[string, unknown, string | undefined]>([
    ['error.message', { error: { message: 'No balance' } }, 'No balance'],
    ['a type worth adding', { type: 'error', error: { type: 'MissingSessionID', message: 'Header required' } }, 'MissingSessionID: Header required'],
    ['a type already said', { error: { type: 'rate_limited', message: 'Rate limited, slow down' } }, 'Rate limited, slow down'],
    ['a code rather than the type', { error: { type: 'invalid_request_error', code: 'model_not_found', message: 'No such model' } }, 'model_not_found: No such model'],
    ['a type alone', { error: { type: 'MissingSessionID' } }, 'MissingSessionID'],
    ['a Google status', [{ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Bad schema' } }], 'INVALID_ARGUMENT: Bad schema'],
    ['an error string', { error: 'model "x" not found' }, 'model "x" not found'],
    ['an error string and a message', { statusCode: 400, error: 'Bad Request', message: 'Unknown model' }, 'Bad Request: Unknown model'],
    ['message', { message: 'Nope' }, 'Nope'],
    ['detail', { detail: 'Not Found' }, 'Not Found'],
    ['a validation list', { detail: [{ loc: ['body'], msg: 'field required' }, { msg: 'too long' }] }, 'field required; too long'],
    ['plain text', 'upstream\n\n  timed out', 'upstream timed out'],
    ['an HTML page', '<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>', '502 Bad Gateway'],
    ['HTML without a title', '<!doctype html><style>p{}</style><p>Blocked</p>', 'Blocked'],
    ['an unknown object', { oops: 1 }, '{"oops":1}'],
    ['an empty object', {}, undefined],
    ['nothing', '', undefined],
  ])('reads %s', (_, body, expected) => expect(read(body)).toBe(expected));

  it('survives absurd nesting', () => {
    const body = '{"message":'.repeat(3000) + '1' + '}'.repeat(3000);
    expect(() => read(body)).not.toThrow();
  });
});

describe('sanitizeDetail', () => {
  it.each([
    ['Bearer abcdef', 'Bearer [redacted]'],
    ['bad key sk-test-abc123.', 'bad key [redacted]'],
    ['bad key sk-proj-****wxyz', 'bad key [redacted]'],
    ['key noc_sk_test_abcdef and oc_sk_test_abcdef', 'key [redacted] and [redacted]'],
    ['AIzaSyTest-1234567890', '[redacted]'],
    ['jwt eyJhbGciOiJI.eyJzdWIi.c2lnbmF0', 'jwt [redacted]'],
    ['id 123e4567-e89b-12d3-a456-426614174000', 'id [redacted]'],
    ['token 9f86d081884c7d659a2feaa0c55ad015', 'token [redacted]'],
    ['see https://x.test/workspace/wrk_01KABCDEFGHJKMNPQRSTVWXYZ0/billing', 'see https://x.test/workspace/[redacted]/billing'],
  ])('redacts %j', (text, expected) => expect(sanitizeDetail(text, [])).toBe(expected));

  it.each([
    'Missing Bearer token',
    'Model deepseek-v4.1-flash-fast is unavailable',
    'claude-sonnet-4-5-20250929 or meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
    'This is a risk-based task-management limit',
  ])('leaves %j alone', (text) => expect(sanitizeDetail(text, [])).toBe(text));

  it('redacts what the request carried, however it is written', () => {
    expect(sanitizeDetail('got hunter2pass / hunter2passX', ['hunter2pass'])).toBe('got [redacted] / [redacted]X');
    expect(sanitizeDetail('{"v":"a\\"b c/d&e"} a%22b%20c%2Fd%26e', ['a"b c/d&e'])).toBe('{"v":"[redacted]"} [redacted]');
    expect(sanitizeDetail('plan is go, going on', ['go'])).toBe('plan is [redacted], going on');
  });

  it('makes one short line', () => {
    expect(sanitizeDetail('a\u0000b\r\n\t c\u202E', [])).toBe('a b c');
    const long = sanitizeDetail('长 '.repeat(500), [])!;
    expect(Array.from(long).length).toBeLessThanOrEqual(180);
    expect(long.endsWith('…')).toBe(true);
  });

  it('does not leave half a secret where a huge body is cut', () => {
    const body = `${' '.repeat(19_990)}sk-test-${'a1'.repeat(40)}`;
    expect(sanitizeDetail(body, []) ?? '').not.toContain('sk');
  });
});
