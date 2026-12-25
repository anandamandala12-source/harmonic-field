// Shared helpers for the browser checks. Run them with: node tests/check.mjs
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch {
  const { execSync } = await import('node:child_process');
  playwright = require(path.join(execSync('npm root -g').toString().trim(), 'playwright'));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.xml': 'application/xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
export let server, BASE = process.env.BASE;
if (!BASE) {
  server = http.createServer(async (req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      if (!file.startsWith(ROOT)) throw new Error('outside the site');
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404, { 'content-type': 'text/html' }).end(await fs.readFile(path.join(ROOT, '404.html'))); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
}

export const browser = await playwright.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const checks = [];
export const check = (name, fn) => checks.push({ name, fn });
export const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
export const near = (a, b, tol) => Math.abs(a - b) <= tol;

export const PHONE = { width: 375, height: 812 }, LAPTOP = { width: 1024, height: 640 };
export const SKY_JSON = { current: { time: '2026-12-21T12:00', temperature_2m: -3, relative_humidity_2m: 55, surface_pressure: 812, wind_speed_10m: 9, wind_direction_10m: 250, cloud_cover: 30, precipitation: 0, is_day: 1 }, daily: { sunrise: ['2026-12-21T07:24'], sunset: ['2026-12-21T16:49'] } };

/** Opens a page with every oscillator recorded and the weather feed answered locally. */
export async function open(url, { viewport = LAPTOP, weather = 'ok', context: opts = {}, init } = {}) {
  // Reduced motion keeps the software-rendered visuals from starving the timers under test.
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', ...opts });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push('page error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push('console: ' + m.text()); });
  await page.route('https://api.open-meteo.com/**', r => weather === 'ok' ? r.fulfill({ json: SKY_JSON }) : r.abort());
  await page.addInitScript(() => {
    const live = new Set(); let made = 0;
    const AC = window.AudioContext.prototype, real = AC.createOscillator;
    AC.createOscillator = function () {
      const o = real.call(this); made++;
      const start = o.start.bind(o); o.start = t => { live.add(o); return start(t); };
      o.addEventListener('ended', () => live.delete(o));
      return o;
    };
    window.__osc = { get live() { return live.size; }, get made() { return made; } };
  });
  if (init) await page.addInitScript(init);
  await page.goto(BASE + url, { waitUntil: 'load' });
  return { page, problems, close: () => context.close() };
}
export const begin = async page => { await page.click('#begin'); await page.waitForFunction(() => window.__hf?.engine?.ctx?.state === 'running', null, { timeout: 8000 }); };

