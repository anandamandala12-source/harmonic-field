// Checks for /sky/.
import { check, open, wait, ok, near, PHONE, SKY_JSON } from './lib.mjs';

const FEED = 'https://api.open-meteo.com/**';
/** What the live feed answers in winter: Carbondale wall-clock times, seven hours behind UTC. */
const feed = over => ({ utc_offset_seconds: -25200, current: { ...SKY_JSON.current, cloud_cover: 10, ...over }, daily: { ...SKY_JSON.daily } });
const NOON = '2026-12-21T19:00:00Z', DUSK = '2026-12-21T23:49:00Z', NIGHT = '2026-12-22T06:59:00Z';
const HERE = { timezoneId: 'America/Denver' };
/** Waits until the page has heard from the feed, or has given up on it. */
const answered = t => t.page.waitForFunction(() => /Live sky/.test(document.getElementById('readout').textContent) || /unavailable/.test(document.getElementById('status').textContent));
/** Loads the sky page again with a fixed clock and this answer from the feed; null means the feed is down. */
async function sky(t, now, json) {
  if (now) await t.page.clock.setFixedTime(new Date(now));
  await t.page.unroute(FEED);
  await t.page.route(FEED, r => json ? r.fulfill({ json }) : r.abort());
  await t.page.reload(); await answered(t);
}
const text = (t, id) => t.page.textContent('#' + id);
const playing = t => t.page.waitForFunction(() => document.getElementById('play').getAttribute('aria-pressed') === 'true', null, { timeout: 20000 });

/** Keeps the page's audio engine in window.__ctx and counts looping noise sources and drop timers. */
const watch = () => {
  const AC = AudioContext.prototype, make = AC.createBufferSource, noise = new Set(), drops = new Set();
  AC.createBufferSource = function () {
    window.__ctx = this; const s = make.call(this); noise.add(s); s.addEventListener('ended', () => noise.delete(s)); return s;
  };
  const set = window.setTimeout, clear = window.clearTimeout;
  window.setTimeout = (fn, ms, ...a) => { const id = set((...b) => { drops.delete(id); fn(...b); }, ms, ...a); if (fn.name === 'dropLoop') drops.add(id); return id; };
  window.clearTimeout = id => { drops.delete(id); clear(id); };
  window.__sky = { get noise() { return noise.size; }, get drops() { return drops.size; } };
};

const USUAL = .0282; // the level this page has always played at, in the weather used below
/** Plays the page into a recording instead of the speakers, so the result does not depend on this computer's speed. */
const record = secs => ({ content: `{
  let seed = 7; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const Offline = OfflineAudioContext; window.AudioContext = function () { return window.__ctx = new Offline(2, 44100 * ${secs}, 44100); };
}` });
const listen = (t, { volume, stopAt } = {}) => t.page.evaluate(async ({ volume, stopAt }) => {
  const $ = id => document.getElementById(id);
  if (volume != null) { $('vol').value = volume; $('vol').dispatchEvent(new Event('input')); }
  $('play').click();
  const c = window.__ctx;
  if (stopAt) c.suspend(stopAt).then(() => { $('stop').click(); c.resume(); });
  const x = (await c.startRendering()).getChannelData(0), at = s => Math.round(s * 44100);
  const rms = (a, b) => { let sum = 0; for (let i = at(a); i < at(b); i++) sum += x[i] * x[i]; return Math.sqrt(sum / (at(b) - at(a))); };
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  return { peak, rms: rms(4, 4.7), before: stopAt && rms(stopAt - .1, stopAt), after: stopAt && rms(stopAt + .01, stopAt + .11) };
}, { volume, stopAt });

/* ---------- the weather feed ---------- */
check('sky plays with live weather and with the feed down', async () => {
  for (const weather of ['ok', 'down']) {
    const t = await open('/sky/', { weather }); await answered(t);
    await t.page.click('#play'); await playing(t);
    ok(await t.page.evaluate(() => window.__osc.live) >= 13, 'no drone started, weather ' + weather);
    const status = await text(t, 'status');
    ok(weather === 'ok' ? status === 'Playing the sky over Carbondale.' : /^Playing\. Live sky unavailable/.test(status), `status line was "${status}" with weather ${weather}`);
    ok(!t.problems.length, t.problems.join(' | '));
    await t.close();
  }
});
check('sky follows Carbondale daylight from every time zone', async () => {
  const seen = {};
  for (const timezoneId of ['America/Denver', 'Europe/Berlin', 'Australia/Sydney']) {
    const t = await open('/sky/', { context: { timezoneId, locale: 'en-US' } });
    for (const [part, now, time] of [['noon', NOON, '12:00'], ['dusk', DUSK, '16:49'], ['night', NIGHT, '23:59']]) {
      await sky(t, now, feed({ time: '2026-12-21T' + time }));
      (seen[part] ||= []).push([timezoneId, parseFloat((await text(t, 'map')).slice(5)), await text(t, 'readout')]);
    }
    await t.close();
  }
  // Carbondale's evening lowers the root by up to 120 cents: 107.93 Hz at noon, 100.70 Hz at night.
  for (const [part, want] of [['noon', 107.93], ['dusk', 104.25], ['night', 100.7]]) {
    for (const [zone, root, readout] of seen[part]) {
      ok(near(root, want, .03), `${part} in Carbondale plays ${root} Hz for a visitor in ${zone}, not ${want}`);
      ok(readout === seen[part][0][2], `${zone} reads "${readout}" at Carbondale's ${part}`);
    }
  }
});
check('sky keeps playing when weather numbers are missing', async () => {
  const t = await open('/sky/'), json = feed({ surface_pressure: null, wind_speed_10m: undefined, time: undefined }); json.daily.sunrise = [null];
  await sky(t, NOON, json);
  await t.page.click('#play'); await playing(t);
  ok(await t.page.evaluate(() => window.__osc.live) >= 13, 'no drone started');
  const all = await text(t, 'readout') + await text(t, 'map');
  ok(!/NaN|undefined|null|Invalid/.test(all), `the readout says "${all}"`);
  ok(!t.problems.length, t.problems.join(' | '));
  await t.close();
});
check('sky holds the last reading when a refresh fails', async () => {
  const t = await open('/sky/'); await sky(t, NOON, feed({ wind_speed_10m: 17 }));
  await t.page.unroute(FEED); await t.page.route(FEED, r => r.fulfill({ status: 500, body: '' }));
  await t.page.evaluate(() => document.getElementById('live').click());
  await t.page.waitForFunction(() => document.getElementById('status').textContent);
  const status = await text(t, 'status'), readout = await text(t, 'readout');
  ok(/holding the last reading/.test(status) && !/default/.test(status), `status line was "${status}"`);
  ok(/17 km\/h/.test(readout) && /Live sky/.test(readout), `the readout says "${readout}"`);
  await t.close();
});

/* ---------- play and stop ---------- */
check('sky shows that it is playing, keeps the screen on, and Stop leaves nothing running', async () => {
  const t = await open('/sky/', { init: `(${watch})();
    window.__lock = { on: 0, off: 0 };
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { __lock.on++; const l = new EventTarget(); l.release = async () => { __lock.off++; l.dispatchEvent(new Event('release')); }; return l; } } });` });
  const look = () => t.page.evaluate(() => { const p = document.getElementById('play'); return { text: p.textContent, pressed: p.getAttribute('aria-pressed'), back: getComputedStyle(p).backgroundColor, stop: document.getElementById('stop').disabled, status: document.getElementById('status').textContent }; });
  const idle = await look();
  ok(idle.pressed === 'false' && idle.stop, 'before playing: ' + JSON.stringify(idle));
  await t.page.click('#play'); await playing(t);
  const on = await look();
  ok(on.text === 'Playing' && on.back !== idle.back && !on.stop && /^Playing the sky/.test(on.status), 'while playing: ' + JSON.stringify(on));
  ok(await t.page.evaluate(() => __lock.on === 1 && __lock.off === 0), 'the screen is not kept on while playing');
  await t.page.click('#stop');
  const off = await look();
  ok(JSON.stringify(off) === JSON.stringify(idle), 'after Stop: ' + JSON.stringify(off));
  await t.page.waitForFunction(() => window.__ctx.state === 'suspended', null, { timeout: 40000 }).catch(() => { throw new Error('the audio engine never rests after Stop'); });
  const left = await t.page.evaluate(() => ({ notes: window.__osc.live, noise: window.__sky.noise, drops: window.__sky.drops, lock: __lock.on - __lock.off }));
  ok(!left.notes && !left.noise && !left.drops && !left.lock, 'still running after Stop: ' + JSON.stringify(left));
  await t.page.click('#play'); await playing(t);
  ok(await t.page.evaluate(() => window.__ctx.state === 'running' && window.__osc.live >= 13), 'Play after a rest brought no sound');
  ok(!t.problems.length, t.problems.join(' | '));
  await t.close();
});
check('sky Stop then Play quickly keeps one drone and one rain timer', async () => {
  const t = await open('/sky/', { init: watch });
  await sky(t, null, feed({ precipitation: 3 })); // no fixed clock here: it would hide the page's timers from the count
  await t.page.click('#play'); await playing(t);
  await t.page.evaluate(() => { for (let i = 0; i < 3; i++) { document.getElementById('stop').click(); document.getElementById('play').click(); } });
  const drops = await t.page.evaluate(() => window.__sky.drops);
  ok(drops === 1, `${drops} rain timers are running`);
  await t.page.waitForFunction(() => window.__osc.live <= 13, null, { timeout: 40000 });
  await wait(600); // time enough for a wrong rest to show
  const s = await t.page.evaluate(() => ({ state: window.__ctx.state, notes: window.__osc.live, noise: window.__sky.noise }));
  ok(s.state === 'running' && s.notes === 13 && s.noise === 1, 'after the old fades ended: ' + JSON.stringify(s));
  await t.close();
});
check('sky Play brings the sound back after a phone call', async () => {
  const t = await open('/sky/', { init: watch });
  await t.page.click('#play'); await playing(t);
  // Phones report "interrupted" after a call or a lock, a state desktop browsers do not have.
  await t.page.evaluate(() => {
    const c = window.__ctx; window.__woken = 0;
    Object.defineProperty(c, 'state', { configurable: true, get: () => 'interrupted' });
    c.resume = async () => { window.__woken++; delete c.state; c.dispatchEvent(new Event('statechange')); };
    c.dispatchEvent(new Event('statechange'));
  });
  ok(await t.page.getAttribute('#play', 'aria-pressed') === 'false', 'the button still says it is playing');
  await t.page.click('#play');
  ok(await t.page.evaluate(() => window.__woken) === 1, 'Play did not wake the audio engine');
  await playing(t);
  ok(await t.page.evaluate(() => window.__osc.live) === 13, 'Play started a second drone');
  await t.close();
});

/* ---------- sound ---------- */
check('sky Stop fades out without a click while the drone is still rising', async () => {
  const t = await open('/sky/', { init: record(4.7) }); await sky(t, NOON, feed());
  const s = await listen(t, { stopAt: 3.5 });
  ok(s.after > s.before * .7 && s.after < s.before * 1.2, `the level went from ${s.before.toFixed(4)} to ${s.after.toFixed(4)} at Stop`);
  await t.close();
});
check('sky volume starts at the usual level and has room above it', async () => {
  // Strong wind in cold, dry, clear air is the loudest weather, and its slow beats all meet at 13.3 seconds.
  const loudest = feed({ wind_speed_10m: 60, temperature_2m: -25, cloud_cover: 0, relative_humidity_2m: 0, surface_pressure: 840 }), heard = {};
  for (const volume of [null, 100, 0]) {
    const t = await open('/sky/', { init: record(volume === 100 ? 13.5 : 4.7), context: HERE }); await sky(t, NOON, loudest);
    heard[volume] = await listen(t, { volume }); await t.close();
    if (process.env.SHOW) console.log('volume', volume, heard[volume]);
  }
  const { null: usual, 100: full, 0: none } = heard;
  ok(near(usual.rms, USUAL, USUAL * .04), `the starting level is ${usual.rms.toFixed(4)}, it should be ${USUAL}`);
  ok(full.rms > usual.rms * 2.1 && full.peak < .6, `full volume: ${(full.rms / usual.rms).toFixed(2)} times louder, peak ${full.peak.toFixed(2)}`);
  ok(none.peak < 1e-4, `volume 0 still sounds at ${none.peak}`);
});

/* ---------- the page ---------- */
/** Contrast of the panel's small text over the brightest patch of sky behind the panel, and the greenest colour in the sky. */
const seeSky = () => {
  const cv = document.getElementById('sky'), ui = document.querySelector('.ui'), c = document.createElement('canvas'); c.width = 36; c.height = 24;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, 36, 24);
  const px = g.getImageData(0, 0, 36, 24).data, lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  const lum = ([r, g, b]) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b), nums = s => s.match(/[\d.]+/g).map(Number);
  const [pr, pg, pb, pa] = nums(getComputedStyle(ui).backgroundColor), box = ui.getBoundingClientRect();
  let back = 0, green = -255;
  for (let i = 0; i < px.length; i += 4) {
    const x = (i / 4 % 36 + .5) / 36 * innerWidth, y = (Math.floor(i / 4 / 36) + .5) / 24 * innerHeight, p = [px[i], px[i + 1], px[i + 2]];
    green = Math.max(green, p[1] - Math.max(p[0], p[2]));
    if (x < box.right && y > box.top) back = Math.max(back, lum(p.map((v, k) => v * (1 - pa) + [pr, pg, pb][k] * pa)));
  }
  const contrast = Math.min(...['.sub', '.status', '.map', '.src', '.links a'].map(q => document.querySelector(q)).filter(Boolean).map(e => (lum(nums(getComputedStyle(e).color)) + .05) / (back + .05)));
  return { contrast, green };
};
check('sky is never green and its text stays readable', async () => {
  const t = await open('/sky/', { viewport: { width: 1440, height: 900 }, context: HERE }), bad = [];
  for (const [name, now, over] of [['noon', NOON], ['golden hour', '2026-12-21T23:15:00Z'], ['dusk', DUSK], ['late dusk', '2026-12-22T00:35:00Z'], ['midnight', NIGHT], ['noon under full cloud', NOON, { cloud_cover: 100 }], ['noon in rain', NOON, { cloud_cover: 90, precipitation: 2.5 }]]) {
    await sky(t, now, feed(over));
    await t.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const s = await t.page.evaluate(seeSky);
    if (process.env.SHOW) console.log(name, s);
    if (s.green > 6) bad.push(`${name} is green by ${s.green}`);
    if (s.contrast < 4.5) bad.push(`${name} text contrast is ${s.contrast.toFixed(2)}`);
  }
  ok(!bad.length, bad.join(' | '));
  await t.close();
});
check('sky controls can all be reached on a phone held sideways', async () => {
  const t = await open('/sky/', { viewport: { width: 812, height: 375 }, context: { hasTouch: true, isMobile: true } });
  await t.page.click('#manual summary');
  const lost = await t.page.evaluate(() => [...document.querySelectorAll('h1,button,input,summary,.ui a')].filter(e => {
    e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(e === hit || e.contains(hit)) && !e.disabled;
  }).map(e => e.id || e.textContent));
  ok(!lost.length, 'cannot be reached: ' + lost.join(', '));
  ok(await t.page.evaluate(() => document.querySelector('.ui').getBoundingClientRect().top) >= 0, 'the panel runs off the top');
  await t.close();
});
check('sky controls are big enough to touch on a phone', async () => {
  const t = await open('/sky/', { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  await t.page.click('#manual summary');
  const small = await t.page.$$eval('button,input,summary,.ui a', els => els.map(e => ({ n: e.id || e.textContent, h: Math.round(e.getBoundingClientRect().height) })).filter(b => b.h < 44));
  ok(!small.length, JSON.stringify(small));
  await t.close();
});
check('sky speaks only its status line', async () => {
  const t = await open('/sky/'); await sky(t, NOON, feed()); await t.page.click('#play'); await playing(t);
  const live = await t.page.$$eval('[aria-live],[role=status],[role=alert]', els => els.map(e => e.id));
  ok(live.join() === 'status', 'spoken parts: ' + live.join(', '));
  const said = await t.page.evaluate(async () => {
    const said = [], s = document.getElementById('status'), w = document.getElementById('m_w');
    const o = new MutationObserver(() => said.push(s.textContent)); o.observe(s, { childList: true, characterData: true, subtree: true });
    for (let v = 20; v < 30; v++) { w.value = v; w.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 10)); }
    return said;
  });
  ok(said.length === 1 && /^Playing/.test(said[0]), 'ten slider steps spoke: ' + JSON.stringify(said));
  await t.close();
});
check('sky links to the other pages and to booking', async () => {
  const t = await open('/sky/');
  const links = await t.page.$$eval('.ui a', els => els.map(a => ({ text: a.textContent, href: a.getAttribute('href'), target: a.target, rel: a.rel })));
  for (const [text, href, away] of [['Harmonic Field', '/'], ['Touch', '/touch/'], ['Book a sound healing session', 'https://www.anandavibration.com/book', true]]) {
    const a = links.find(l => l.href === href);
    ok(a?.text === text && (!away || a.target === '_blank' && /noopener/.test(a.rel)), `no good "${text}" link: ` + JSON.stringify(a));
  }
  await t.close();
});
