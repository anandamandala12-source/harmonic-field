// Makes the icon files and the two link pictures at the site root. Not a check: run it by hand.
//   node tests/make-images.mjs            everything
//   node tests/make-images.mjs icons      only the icons
//   node tests/make-images.mjs sky touch  only those link pictures
// The link pictures are screenshots of the real pages while they play, so make them again when a page's look changes.
// A picture over 400 KB is brought down to 256 colours, like og.png. That step needs ImageMagick.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { browser, server, BASE, SKY_JSON, wait } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2), wanted = name => !only.length || only.includes(name);
const save = async (name, body) => { await fs.writeFile(path.join(ROOT, name), body); console.log(`${name}  ${(body.length / 1024).toFixed(0)} KB`); };

/* ---------- icons: the ring mark from index.html ---------- */
const DARK = '#0b0b14', AMBER = '#e8a85c';
// The start screen's mark, drawn on a 48 unit square. `width` is how much of the icon the outer ring fills.
const mark = width => `<g transform="translate(16 16) scale(${32 * width / 42}) translate(-24 -24)" fill="none" stroke="${AMBER}">
  <circle cx="24" cy="24" r="21" stroke-width="1.5"/><circle cx="24" cy="24" r="10.5" stroke-width="1.5"/>
  <circle cx="24" cy="24" r="7" stroke-width="1" opacity=".55"/><circle cx="24" cy="24" r="5.25" stroke-width=".8" opacity=".35"/>
  <circle cx="24" cy="24" r="2" fill="${AMBER}" stroke="none"/></g>`;
// The browser tab's mark: the same rings, fewer and thicker, so they hold at 16 px.
const TAB_MARK = `<g fill="none" stroke="${AMBER}"><circle cx="16" cy="16" r="10" stroke-width="2"/><circle cx="16" cy="16" r="5" stroke-width="1.5"/><circle cx="16" cy="16" r="1.6" fill="${AMBER}" stroke="none"/></g>`;

async function draw(size, art, corner) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block}</style><svg width="${size}" height="${size}" viewBox="0 0 32 32"><rect width="32" height="32" rx="${corner}" fill="${DARK}"/>${art}</svg>`);
  // Square icons have no transparent pixels: phones cut the corners themselves.
  const png = await page.screenshot({ omitBackground: corner > 0 });
  await page.close();
  return png;
}
/** An .ico file is a short table followed by the PNG files themselves. */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head[e] = size; head[e + 1] = size;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(at, e + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pngs.map(p => p.png)]);
}
if (wanted('icons')) {
  await save('apple-touch-icon.png', await draw(180, mark(.72), 0));
  await save('icon-192.png', await draw(192, mark(.72), 8));
  await save('icon-512.png', await draw(512, mark(.72), 8));
  // Android may crop this one to a circle 80% wide; the mark stays well inside it.
  await save('icon-maskable-512.png', await draw(512, mark(.6), 0));
  const tab = [];
  for (const size of [16, 32, 48]) tab.push({ size, png: await draw(size, TAB_MARK, 8) });
  await save('favicon.ico', ico(tab));
}

/* ---------- link pictures: 1200x630, the size of og.png ---------- */
/** Opens a page with fixed randomness and a fixed evening sky, so the same page gives nearly the same picture. */
async function shoot(url, name, play) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, timezoneId: 'America/Denver', locale: 'en-US' });
  const page = await context.newPage();
  await page.addInitScript(() => { let s = 55; Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; });
  await page.clock.setFixedTime(new Date('2026-12-21T16:55:00-07:00'));
  await page.route('https://api.open-meteo.com/**', r => r.fulfill({ json: { ...SKY_JSON, utc_offset_seconds: -25200, current: { ...SKY_JSON.current, time: '2026-12-21T16:55', cloud_cover: 15, wind_speed_10m: 8, is_day: 0 } } }));
  await page.goto(BASE + url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await play(page);
  const png = await page.screenshot();
  await save(name, png.length < 400 * 1024 ? png : execFileSync('convert', ['png:-', '-dither', 'FloydSteinberg', '-colors', '256', '-strip', 'png8:-'], { input: png }));
  await context.close();
}
if (wanted('sky')) await shoot('/sky/', 'og-sky.png', async page => { await page.click('#play'); await page.mouse.move(0, 0); await wait(5000); });
if (wanted('touch')) await shoot('/touch/', 'og-touch.png', async page => { await page.click('#begin'); await page.mouse.move(0, 0); await wait(8000); });

await browser.close(); server?.close();
