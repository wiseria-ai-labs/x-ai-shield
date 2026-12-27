import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

/** Chromium path: $CHROMIUM, else the newest Playwright download. Branded Chrome cannot sideload from the CLI. */
export function chromiumPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const cache = join(homedir(), '.cache/ms-playwright');
  const found = (existsSync(cache) ? readdirSync(cache) : [])
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((d) => join(cache, d, 'chrome-linux64/chrome'))
    .find((p) => existsSync(p));
  if (!found) throw new Error('No Chromium found; set CHROMIUM=/path/to/chrome');
  return found;
}

export function launchBrowser() {
  return chromium.launch({ executablePath: chromiumPath() });
}
