// Renders assets/icon.svg to public/icons/*.png. Usage: node scripts/gen-icons.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { launchBrowser } from './browser.mjs';

const svg = readFileSync(new URL('../assets/icon.svg', import.meta.url), 'utf8');
const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage();
for (const size of [16, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: new URL(`${size}.png`, out).pathname, omitBackground: true });
}
await browser.close();
