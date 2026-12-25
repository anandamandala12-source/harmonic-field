// Browser checks for harmonicfield.org. Every merge to main goes live, so run this first:
//   node tests/check.mjs            all checks
//   node tests/check.mjs pause sky  only checks whose name contains one of these words
//   BASE=https://harmonicfield.org node tests/check.mjs   the same checks against the live site
//   WORKERS=2 node tests/check.mjs  fewer at a time, for a slow computer
// Needs Node 20+ and Playwright with Chromium (npm i -g playwright && npx playwright install chromium).
import { checks, browser, server } from './lib.mjs';
import './shared.checks.mjs';
import './home.checks.mjs';
import './touch.checks.mjs';
import './sky.checks.mjs';

const only = process.argv.slice(2);
const list = checks.filter(c => !only.length || only.some(w => c.name.includes(w)));
let failed = 0;
const queue = [...list];
const worker = async () => {
  for (let c; (c = queue.shift());) {
    const t0 = Date.now();
    try { await c.fn(); console.log(`ok    ${c.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
    catch (e) { failed++; console.log(`FAIL  ${c.name}\n      ${e.message.split('\n')[0]}`); }
  }
};
await Promise.all(Array.from({ length: +process.env.WORKERS || 4 }, worker));
await browser.close(); server?.close();
console.log(`${list.length - failed} of ${list.length} checks passed`);
process.exit(failed || !list.length ? 1 : 0);
