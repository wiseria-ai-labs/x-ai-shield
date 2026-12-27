// Runs the browser suites side by side; each has its own profile and mock server.
// Screenshots go to .e2e/. Usage: npm run build && npm run e2e
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SUITES = ['timeline', 'provider'];

const run = (suite) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(`e2e-${suite}.mjs`, import.meta.url))]);
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (output += d));
    child.on('close', (code) => {
      console.log(`${suite}\n${output}`);
      resolve(code === 0);
    });
  });

const passed = await Promise.all(SUITES.map(run));
if (passed.includes(false)) process.exitCode = 1;
