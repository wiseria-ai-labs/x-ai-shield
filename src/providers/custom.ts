import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider } from './base';
import { assertOk, parseBody, postJson } from './http';
import { parseResults } from './parse';

/** Hosted API contract: POST { version, language, model?, posts } -> { results }. */
export class CustomApiProvider extends BaseProvider {
  readonly id = 'custom_api';

  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const { apiKey, baseUrl, model } = this.config;
    const res = await postJson(
      baseUrl.trim(),
      apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      { version: '0.1', language: opts.language, ...(model ? { model } : {}), posts },
      opts.signal,
    );
    assertOk(res);
    return parseResults(parseBody(res), posts, opts.language);
  }
}
