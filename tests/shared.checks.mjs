// Checks every page must pass.
import { check, open, begin, wait, ok, browser, BASE, PHONE } from './lib.mjs';

/* ---------- pages ---------- */
for (const url of ['/', '/touch/', '/sky/', '/studio/']) {
  check(`loads clean on a phone: ${url}`, async () => {
    const t = await open(url, { viewport: PHONE });
    await wait(600);
    const m = await t.page.evaluate(() => ({ w: document.documentElement.scrollWidth, vw: innerWidth, title: document.title, h1: document.querySelectorAll('h1').length, desc: !!document.querySelector('meta[name=description]')?.content }));
    ok(m.w <= m.vw, `page is ${m.w}px wide on a ${m.vw}px phone`);
    ok(m.title && m.h1 === 1 && m.desc, 'needs a title, one h1 and a description: ' + JSON.stringify(m));
    ok(!t.problems.length, t.problems.join(' | '));
    await t.close();
  });
}

/* ---------- tuning: whole-number multiples of a 55 Hz root, nothing between the root and its octave ---------- */
for (const url of ['/', '/touch/', '/studio/']) {
  check(`tuning holds in every mood: ${url}`, async () => {
    const t = await open(url); await begin(t.page);
    await wait(2500); // let the opening glide settle
    const bad = await t.page.evaluate(async () => {
      const E = window.__hf.engine, out = [];
      for (let i = 0; i < SCENES.length; i++) {
        E.setScene(i, .05); await new Promise(r => setTimeout(r, 250));
        if (E.targetRoot !== 55) out.push(`${SCENES[i].name}: root ${E.targetRoot}`);
        E.partials.forEach(P => { if (Math.abs(P.o.frequency.value - 55 * P.h) > .01 || P.h !== Math.round(P.h)) out.push(`${SCENES[i].name}: partial ${P.h} at ${P.o.frequency.value}`); });
        const carrier = E.isoO.frequency.value / 55;
        if (Math.abs(carrier - Math.round(carrier)) > .01) out.push(`${SCENES[i].name}: pulse tone at ${carrier.toFixed(3)} x root`);
        const div = 55 / E.pulseHz(); if (Math.abs(div - Math.round(div)) > 1e-6) out.push(`${SCENES[i].name}: pulse is not root / n`);
      }
      return out;
    });
    ok(!bad.length, bad.slice(0, 5).join(' | '));
    await t.close();
  });
}

/* ---------- site files: icons, manifest, link pictures, links and page data ---------- */
const SITE = 'https://harmonicfield.org', PUBLIC = ['/', '/touch/', '/sky/'];
/** Reads a file of the site under test. Full harmonicfield.org addresses are read from there too. */
async function get(url) {
  const res = await fetch(new URL(url.replace(SITE, ''), BASE));
  return { status: res.status, type: res.headers.get('content-type') || '', body: Buffer.from(await res.arrayBuffer()) };
}
const source = async url => (await get(url)).body.toString();
const attr = (tag, name) => tag?.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
/** The first <link rel> or <meta name/property> in a page's source, as its href or content. */
const link = (html, rel) => attr((html.match(/<link\s[^>]*>/g) || []).find(t => attr(t, 'rel') === rel), 'href');
const meta = (html, name) => attr((html.match(/<meta\s[^>]*>/g) || []).find(t => (attr(t, 'name') || attr(t, 'property')) === name), 'content');
/** Every address a page's source links to, as a path on this site or a full address elsewhere. */
const hrefs = (html, url) => [...html.matchAll(/<a\s[^>]*?href="([^"]*)"/g)].map(m => new URL(m[1], SITE + url).href.replace(SITE, ''));

/** Opens images in the browser and returns their real sizes; 0 when one does not load. */
async function sizes(urls) {
  const page = await browser.newPage();
  await page.goto(new URL('/robots.txt', BASE).href);
  const out = await page.evaluate(list => Promise.all(list.map(async src => {
    const i = new Image(); i.src = src;
    try { await i.decode(); return `${i.naturalWidth}x${i.naturalHeight}`; } catch { return '0x0'; }
  })), urls.map(u => u.replace(SITE, '')));
  await page.close();
  return out;
}

for (const url of [...PUBLIC, '/404.html']) {
  check(`site files: icon, manifest and colour in the head of ${url}`, async () => {
    const html = await source(url);
    ok(link(html, 'apple-touch-icon') === '/apple-touch-icon.png', 'no apple-touch-icon link');
    ok(link(html, 'manifest') === '/manifest.webmanifest', 'no manifest link');
    const page = await browser.newPage();
    await page.route('https://api.open-meteo.com/**', r => r.abort());
    await page.goto(new URL(url, BASE).href);
    const cdp = await page.context().newCDPSession(page), m = await cdp.send('Page.getAppManifest');
    const colour = await page.evaluate(() => {
      const hex = c => { const g = document.createElement('canvas').getContext('2d'); g.fillStyle = c; return g.fillStyle; };
      const theme = document.querySelector('meta[name=theme-color]')?.content;
      return { theme: theme && hex(theme), back: hex(getComputedStyle(document.body).backgroundColor), root: hex(getComputedStyle(document.documentElement).backgroundColor) };
    });
    await page.close();
    ok(m.data && !m.errors.length, 'the browser cannot read the manifest: ' + JSON.stringify(m.errors));
    ok(colour.theme, 'no theme-color');
    ok([colour.back, colour.root].includes(colour.theme), 'theme-color is not the page background: ' + JSON.stringify(colour));
  });
}

check('site files: icons are the sizes they claim', async () => {
  const m = JSON.parse(await source('/manifest.webmanifest'));
  ok(m.name === 'Harmonic Field' && m.start_url === '/' && m.scope === '/' && m.display === 'standalone', 'manifest name, start, scope or display is wrong');
  ok(m.icons.some(i => i.purpose === 'maskable'), 'no maskable icon');
  const want = m.icons.concat(m.shortcuts.flatMap(s => s.icons)).map(i => [i.src, i.sizes]).concat([['/apple-touch-icon.png', '180x180']]);
  const got = await sizes(want.map(w => w[0]));
  ok(got.every((g, i) => g === want[i][1]), want.map((w, i) => `${w[0]} is ${got[i]}, not ${w[1]}`).filter((_, i) => got[i] !== want[i][1]).join(' | '));
  for (const s of m.shortcuts) ok(PUBLIC.includes(s.url) && (await get(s.url)).status === 200, `shortcut ${s.url} does not open`);
  // An iPhone paints see-through pixels black, so its icon has none: PNG colour type 2 is plain RGB.
  ok((await get('/apple-touch-icon.png')).body[25] === 2, 'the iPhone icon has a transparency layer');
  const ico = (await get('/favicon.ico')).body;
  ok(ico.readUInt16LE(2) === 1 && [16, 32, 48].every((s, i) => ico[6 + 16 * i] === s), 'favicon.ico does not hold 16, 32 and 48');
  ok((await sizes(['/favicon.ico']))[0] !== '0x0', 'favicon.ico does not load');
});

check('site files: every page has its own link picture', async () => {
  const pages = await Promise.all(PUBLIC.map(async url => { const html = await source(url); return { url, img: meta(html, 'og:image'), alt: meta(html, 'og:image:alt'), w: meta(html, 'og:image:width'), h: meta(html, 'og:image:height') }; }));
  const bad = [];
  const got = await sizes(pages.map(p => p.img || '/none.png'));
  for (const [i, p] of pages.entries()) {
    if (!p.img?.startsWith(SITE + '/')) { bad.push(`${p.url} needs a full og:image address`); continue; }
    if (got[i] !== '1200x630' || `${p.w}x${p.h}` !== got[i]) bad.push(`${p.url} picture is ${got[i]}, tagged ${p.w}x${p.h}`);
    const kb = (await get(p.img)).body.length / 1024;
    if (kb > 400) bad.push(`${p.url} picture is ${kb.toFixed(0)} KB`);
    if (!p.alt) bad.push(`${p.url} picture has no alt text`);
  }
  for (const key of ['img', 'alt']) if (new Set(pages.map(p => p[key])).size < pages.length) bad.push(`pages share the same og:image ${key === 'img' ? 'file' : 'alt text'}`);
  ok(!bad.length, bad.join(' | '));
});

check('site files: every link inside the site works', async () => {
  const bad = [];
  for (const url of [...PUBLIC, '/404.html', '/llms.txt', '/sitemap.xml']) {
    const text = await source(url);
    const list = url.endsWith('.txt') || url.endsWith('.xml') ? [...text.matchAll(/https:\/\/harmonicfield\.org[^\s)<]*/g)].map(m => m[0].replace(SITE, '') || '/') : hrefs(text, url);
    if (/\/studio\b/i.test(list.join(' '))) bad.push(`${url} links to /studio/`);
    for (const to of new Set(list.filter(h => h.startsWith('/')))) if ((await get(to)).status !== 200) bad.push(`${url} links to ${to}, which is missing`);
  }
  for (const f of ['/sitemap.xml', '/llms.txt']) { const text = await source(f); for (const p of PUBLIC) if (!new RegExp(SITE + p + '[<)]').test(text)) bad.push(`${f} leaves out ${p}`); }
  ok(!bad.length, bad.join(' | '));
});

check('site files: a missing page leads back to all three pages', async () => {
  const page = await browser.newPage({ viewport: PHONE });
  const res = await page.goto(new URL('/no/such/page', BASE).href);
  ok(res.status() === 404, 'status is ' + res.status());
  const links = await page.$$eval('a', as => as.map(a => { const b = a.getBoundingClientRect(); return { to: a.pathname, here: a.origin === location.origin, w: b.width, h: b.height }; }));
  await page.close();
  for (const p of PUBLIC) ok(links.some(l => l.here && l.to === p), 'no link to ' + p);
  ok(links.every(l => l.w >= 44 && l.h >= 44), 'a link is smaller than 44 px: ' + JSON.stringify(links));
});

check('site files: page data parses and the tuning words are right', async () => {
  const bad = [];
  for (const url of [...PUBLIC, '/studio/', '/404.html']) {
    const html = await source(url);
    if (/just[\s-]+intonation/i.test(html)) bad.push(`${url} says "just intonation"; the words are "harmonic series of the root"`);
    const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => m[1]);
    if (PUBLIC.includes(url) && !data.length) bad.push(`${url} has no JSON-LD`);
    for (const d of data) {
      try { const j = JSON.parse(d); if (PUBLIC.includes(url) && j.url !== SITE + url) bad.push(`${url} JSON-LD points to ${j.url}`); }
      catch (e) { bad.push(`${url} JSON-LD: ${e.message}`); }
    }
  }
  ok(!bad.length, bad.join(' | '));
});
