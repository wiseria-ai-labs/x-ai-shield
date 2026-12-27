// Two passes: pages and the service worker may share ES module chunks, while
// the content script must be one classic script with no imports.
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = resolve(root, 'src');
const outDir = resolve(root, 'dist');
const common = { configFile: false, base: '', logLevel: 'warn' };
const target = 'chrome116';

await build({
  ...common,
  root: resolve(src, 'pages'),
  publicDir: resolve(root, 'public'),
  build: {
    outDir,
    emptyOutDir: true,
    target,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        popup: resolve(src, 'pages/popup/index.html'),
        options: resolve(src, 'pages/options/index.html'),
        background: resolve(src, 'background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name].js'),
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});

await build({
  ...common,
  root,
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: false,
    target,
    lib: {
      entry: resolve(src, 'content/index.ts'),
      formats: ['iife'],
      name: 'XAiShield',
      fileName: () => 'content.js',
    },
  },
});
