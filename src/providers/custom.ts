import type { DiagnoseOptions, DiagnosisResult, PostInput } from '../shared/types';
import { BaseProvider } from './base';
import { requestHeaders } from './headers';
import { assertOk, parseBody, postJson } from './http';
import { parseResults } from './parse';

/** Hosted API contract: POST { version, language, model?, posts } -> { results }. */
export class CustomApiProvider extends BaseProvider {
  async diagnoseBatch(posts: PostInput[], opts: DiagnoseOptions = { language: 'zh' }): Promise<DiagnosisResult[]> {
    const { baseUrl, model } = this.config;
    const res = await postJson(
      baseUrl.trim(),
      requestHeaders(this.config),
      { version: '0.1', language: opts.language, ...(model ? { model } : {}), posts },
      opts.signal,
    );
    assertOk(res);
    return parseResults(parseBody(res), posts, opts.language);
  }
}
