// Checks that dist/ is a loadable extension: valid manifest, every referenced
// file present, a classic content script, and correctly sized icons.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const errors = [];
const seen = new Map();

const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function need(file, from) {
  const path = normalize(file).replace(/^\//, '');
  if (seen.has(path)) return;
  const ok = existsSync(join(dist, path));
  seen.set(path, ok);
  if (!ok) return void errors.push(`${from} references missing ${path}`);
  const text = /\.(html|js|css)$/.test(path) ? readFileSync(join(dist, path), 'utf8') : '';
  const local = (ref) => (ref.startsWith('/') ? ref : join(dirname(path), ref));
  if (path.endsWith('.html')) {
    for (const [, ref] of text.matchAll(/(?:src|href)="([^"]+)"/g)) need(local(ref), path);
    if (/<script(?![^>]*\bsrc=)/.test(text)) errors.push(`${path} has an inline script (blocked by CSP)`);
  }
  if (path.endsWith('.js') && path !== 'content.js') {
    for (const [, ref] of text.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)) need(local(ref), path);
  }
}

if (manifest.manifest_version !== 3) errors.push('manifest_version is not 3');
if (manifest.version !== pkg.version) errors.push(`version mismatch: ${manifest.version} vs ${pkg.version}`);
if (manifest.permissions.join() !== 'storage') errors.push(`unexpected permissions: ${manifest.permissions}`);

for (const set of [manifest.icons, manifest.action.default_icon]) {
  for (const [size, file] of Object.entries(set)) {
    need(file, 'manifest');
    const width = existsSync(join(dist, file)) ? readFileSync(join(dist, file)).readUInt32BE(16) : 0;
    if (width !== Number(size)) errors.push(`${file} is ${width}px wide, expected ${size}`);
  }
}
need(manifest.background.service_worker, 'manifest');
need(manifest.action.default_popup, 'manifest');
need(manifest.options_ui.page, 'manifest');
for (const script of manifest.content_scripts) {
  for (const file of [...script.js, ...(script.css ?? [])]) need(file, 'manifest');
  for (const file of script.js) {
    const code = readFileSync(join(dist, file), 'utf8');
    try {
      new Function(code); // Parses as a classic script: top-level import/export would throw.
    } catch (e) {
      errors.push(`${file} is not a classic script: ${e.message}`);
    }
    if (/\bimport\s*\(/.test(code)) errors.push(`${file} uses dynamic import`);
  }
}

for (const [file, ok] of [...seen].sort()) console.log(`${ok ? 'ok     ' : 'MISSING'} ${file}`);
if (errors.length) {
  console.error(`\n${errors.join('\n')}`);
  process.exit(1);
}
console.log(`\nmanifest v${manifest.manifest_version}, version ${manifest.version}: ${seen.size} referenced files present`);
