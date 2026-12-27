import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromiumPath } from './browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
export const shots = join(root, '.e2e');

/** Chromium with dist/ loaded, in a profile of its own so that suites can run side by side. `overrides` are Playwright context options. */
export async function launch(overrides = {}) {
  mkdirSync(shots, { recursive: true });
  // Chrome's permission prompt cannot be answered from here, so a copy of dist/ gets
  // access to localhost up front. 127.0.0.1 stays ungranted.
  const dist = mkdtempSync(join(tmpdir(), 'xas-dist-'));
  cpSync(join(root, 'dist'), dist, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  manifest.host_permissions.push('http://localhost/*');
  writeFileSync(join(dist, 'manifest.json'), JSON.stringify(manifest));

  const profile = mkdtempSync(join(tmpdir(), 'xas-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromiumPath(),
    headless: false,
    viewport: { width: 1000, height: 900 },
    args: ['--headless=new', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    ...overrides,
  });
  context.setDefaultTimeout(10_000); // Fail fast; everything here is local.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const problems = [];
  return {
    context,
    id: new URL(worker.url()).host,
    /** Page errors and warnings seen so far. */
    problems,
    watch(page) {
      page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`));
      page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${page.url()}: ${m.text()}`));
    },
    step: (name) => console.log(`ok  ${name}`),
    async close() {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
      rmSync(dist, { recursive: true, force: true });
    },
  };
}
