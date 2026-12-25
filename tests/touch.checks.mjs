// Checks for /touch/ and /studio/, which share the same engine.
import { check, open, begin, wait, ok, near, PHONE } from './lib.mjs';

const BOTH = ['/touch/', '/studio/'];
const IPAD = { width: 820, height: 1180 };
const FINGER = { hasTouch: true, isMobile: true };
const until = (t, fn, arg, timeout = 8000) => t.page.waitForFunction(fn, arg, { timeout, polling: 100 });
/** Waits for a condition and fails with a plain sentence when it never comes. */
const soon = (t, msg, fn, arg, timeout) => until(t, fn, arg, timeout).catch(() => { throw new Error(msg); });
const clean = t => ok(!t.problems.length, t.problems.join(' | '));

/** Loudest sample at the speakers (usually about .5). Silence has to last a few reads, so one quiet moment does not count. */
const peak = () => { const a = __hf.engine.analyser, x = new Float32Array(a.fftSize); a.getFloatTimeDomainData(x); return Math.max(...x.map(Math.abs)); };
const loud = (t, timeout = 12000) => t.page.waitForFunction(`(${peak})() > .1`, null, { timeout });
const silent = (t, msg, timeout = 7000) => t.page.waitForFunction(`window.__quiet = (${peak})() < .006 ? (window.__quiet || 0) + 1 : 0, window.__quiet > 5`, null, { timeout, polling: 60 }).catch(() => { throw new Error(msg); });
/** The pulse tone at a clear level, without the breath noise that comes and goes on /touch/. */
const tone = () => { const { engine: E, fx } = __hf; E.beatMode = 'isochronic'; E.pulseOn = true; E.ctl.beatLevel = .5; if (fx) fx.targets.air = false; };

/** A pretend screen lock that remembers what the page asked for. */
const lockStub = () => {
  window.__lock = { asked: 0, held: null };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
    const l = new EventTarget(); window.__lock.asked++; window.__lock.held = l;
    l.release = async () => { if (window.__lock.held === l) window.__lock.held = null; l.dispatchEvent(new Event('release')); };
    return l;
  } } });
};
const ringing = () => { const e = __hf.engine, eff = e.eff.bind(e); e.eff = () => ({ ...eff(), density: 3 }); };   // many strikes, so a pile-up shows

/* ---------- both pages: the engine they share ---------- */
for (const url of BOTH) {
  check('the level silences the pulse tone too: ' + url, async () => {
    const t = await open(url); await begin(t.page);
    await t.page.evaluate(tone);
    await loud(t); const usual = await t.page.evaluate(() => __hf.engine.toneOut?.gain.value);
    await t.page.evaluate(() => __hf.engine.setVolume(0));
    await silent(t, 'something still sounds with the level at 0');
    ok(usual === 1, `at the usual level the tone plays ${usual} times as loud as it always did`);
    clean(t); await t.close();
  });

  check('the sleep timer ends in silence and stays asleep: ' + url, async () => {
    const t = await open(url, { init: lockStub }); await begin(t.page);
    await t.page.evaluate(tone);
    await loud(t); await soon(t, 'the screen was not kept awake while playing', () => __lock.held);
    await t.page.evaluate(() => { __hf.sleep.set(1); __hf.sleep.endAt = performance.now() + 5000; });   // the last five seconds of the timer
    await silent(t, 'something still sounds at the end of the sleep timer', 5400);
    await soon(t, 'the audio was never put to rest', () => __hf.engine.ctx.state === 'suspended');
    await t.page.evaluate(ringing); const made = await t.page.evaluate(() => __osc.made);
    await wait(2600);   // two rounds of the page's own audio watchdog
    const after = await t.page.evaluate(() => ({ state: __hf.engine.ctx.state, made: __osc.made, held: !!__lock.held }));
    ok(after.state === 'suspended', 'the page woke itself up again after the sleep timer');
    ok(after.made === made, `${after.made - made} strikes piled up while asleep, to sound all at once on waking`);
    ok(!after.held, 'the screen is still kept awake after the sleep timer');
    await t.page.evaluate(() => __hf.sleep.wake());
    await soon(t, 'the screen lock did not come back on waking', () => __hf.engine.ctx.state === 'running' && __lock.held);
    clean(t); await t.close();
  });

  check('the tones start on pitch: ' + url, async () => {
    const t = await open(url, { init: () => { const real = OscillatorNode.prototype.start; const at440 = []; OscillatorNode.prototype.start = function (w) { if (this.frequency.value === 440) at440.push(this); return real.call(this, w); };
      window.__slid = () => at440.filter(o => Math.abs(o.frequency.value - 440) > 2).length; } });   // 440 Hz is also the 8th harmonic of 55, which stays there
    await begin(t.page); await wait(1500);
    const n = await t.page.evaluate(() => __slid()); ok(!n, n + ' tones start at 440 Hz and slide to their pitch');
    await t.close();
  });

  check('the screen lock comes back after the system takes it: ' + url, async () => {
    const t = await open(url, { init: lockStub }); await wait(1200);
    ok(!await t.page.evaluate(() => __lock.asked), 'the screen is kept awake before anything plays');
    await begin(t.page); await soon(t, 'no screen lock while playing', () => __lock.held);
    await t.page.evaluate(() => __lock.held.release());
    await soon(t, 'the screen lock was lost for good', () => __lock.held && __lock.asked === 2, null, 4000);
    await t.close();
  });

  check('a layer switched off and on does not stack voices: ' + url, async () => {
    const t = await open(url); await begin(t.page);
    const n = await t.page.evaluate(async () => {
      const pause = ms => new Promise(r => setTimeout(r, ms)), E = __hf.engine, R = __hf.rack;
      E.eff = (eff => () => ({ ...eff(), density: 0 }))(E.eff.bind(E)); await pause(100);
      const made0 = __osc.made; R.toggle('choir', true); await pause(200);
      const once = __osc.made - made0;
      for (let i = 0; i < 4; i++) { R.toggle('choir', false); await pause(60); R.toggle('choir', true); await pause(60); }
      return { once, more: __osc.made - made0 - once, on: R.L.choir.on, voices: !!R.L.choir.nodes };
    });
    ok(n.once > 0 && n.on && n.voices, 'the choir did not play');
    ok(n.more < n.once, `${n.more} extra oscillators after switching the choir off and on (one set is ${n.once})`);
    clean(t); await t.close();
  });

  check('Begin pressed twice makes one engine, and works after a failure: ' + url, async () => {
    const t = await open(url, { init: () => { const AC = window.AudioContext; window.__engines = 0; window.__fail = true;
      window.AudioContext = class extends AC { constructor(o) { if (window.__fail) { window.__fail = false; throw new Error('no audio device'); } super(o); window.__engines++; } }; } });
    await t.page.click('#begin'); await wait(300);
    ok(/could not start/.test(await t.page.evaluate(() => document.body.textContent)), 'a failed start is not explained');
    await t.page.evaluate(() => { const b = document.getElementById('begin'); b.click(); b.click(); });
    await until(t, () => __hf.engine.ctx?.state === 'running');
    await t.page.evaluate(() => document.getElementById('begin')?.click()); await wait(300);
    const n = await t.page.evaluate(() => __engines); ok(n === 1, n + ' engines were built');
    clean(t); await t.close();
  });
}

/* ---------- touch: fade ---------- */
check('touch rests after a fade and Return brings it back', async () => {
  const t = await open('/touch/', { init: lockStub }); await begin(t.page); await loud(t);
  await t.page.evaluate(() => __hf.fx.startFade(1 / 60));
  await soon(t, 'the fade never ended', () => __hf.fx.faded); await silent(t, 'something still sounds after the fade');
  await soon(t, 'the audio keeps running in silence after the fade', () => __hf.engine.ctx.state === 'suspended', null, 4000);
  const made = await t.page.evaluate(() => { __hf.fx.fire('gong', 1); return __osc.made; }); await wait(2600);
  const s = await t.page.evaluate(() => ({ state: __hf.engine.ctx.state, held: !!__lock.held, made: __osc.made }));
  ok(s.state === 'suspended', 'the watchdog undid the fade'); ok(!s.held, 'the screen is kept awake after the fade'); ok(s.made === made, 'strikes piled up in the silence');
  await t.page.click('#fade-btn');
  await soon(t, 'Return did not bring the sound back', () => __hf.engine.ctx.state === 'running' && __hf.fx.fadeMul > 0 && !__hf.fx.faded && __lock.held);
  clean(t); await t.close();
});

/* ---------- touch: phones ---------- */
const scrolled = () => Math.max(...[...document.querySelectorAll('*')].map(e => e.scrollTop));
const spot = (t, sel) => t.page.evaluate(sel => { const e = document.querySelector(sel); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
/** One finger: down at p, moved by dy in small steps, held if asked, then up. */
async function finger(t, p, { dx = 0, dy = 0, hold = 0 } = {}) {
  const cdp = await t.page.context().newCDPSession(t.page), at = k => [{ x: p.x + dx * k, y: p.y + dy * k }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  if (hold) await wait(hold);
  if (dx || dy) for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / 8) }); await wait(16); }
  return { up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) };
}

check('touch fits every phone width', async () => {
  for (const width of [320, 360, 375, 390, 414, 430, 480]) {
    const t = await open('/touch/', { viewport: { width, height: 760 }, context: FINGER });
    ok(await t.page.evaluate(() => document.body.scrollWidth) <= width, `the start screen is wider than a ${width} px phone`);
    await begin(t.page);
    const wide = await t.page.evaluate(() => [...document.querySelectorAll('#app button, #app canvas, .xy, .rib')].filter(e => e.offsetParent && !e.closest('.vh') && e.getBoundingClientRect().right > innerWidth).map(e => e.id || e.textContent.trim()));
    ok(!wide.length && await t.page.evaluate(() => document.body.scrollWidth) <= width, `cut off at ${width} px: ${wide.join(', ')}`);
    const cut = await t.page.evaluate(() => [...document.querySelectorAll('.pn, .gest')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
    ok(!cut.length, `names cut short at ${width} px: ${cut.join(', ')}`);
    await t.close();
  }
});

check('touch buttons are big enough on a phone, upright and sideways', async () => {
  for (const viewport of [PHONE, { width: 812, height: 375 }]) {
    const t = await open('/touch/', { viewport, context: FINGER });
    const small = () => t.page.evaluate(() => [...document.querySelectorAll('button, .links a, .rib')].filter(e => e.offsetParent && !e.classList.contains('vh')).map(e => [e.textContent.trim(), e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < 43.5 || r.width < 43.5)).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`));
    let bad = await t.page.evaluate(() => [...document.querySelectorAll('#gate button, #gate a')].map(e => [e.textContent, e.getBoundingClientRect().height]).filter(([, h]) => h < 43.5).map(String));
    ok(!bad.length, 'too small on the start screen: ' + bad.join(', '));
    const low = await t.page.evaluate(() => { const a = [...document.querySelectorAll('#gate a')].at(-1); a.scrollIntoView({ block: 'end' }); return a.getBoundingClientRect().bottom - innerHeight; });
    ok(low <= 1, `the last link on the start screen is out of reach by ${Math.round(low)} px at ${viewport.width} px`);
    await begin(t.page);
    for (const tab of ['breath', 'pulse', 'mix', 'voice']) {
      await t.page.evaluate(tab => document.querySelector(`[data-tab=${tab}]`).click(), tab);
      bad = await small(); ok(!bad.length, `too small at ${viewport.width} px, ${tab}: ${bad.join(', ')}`);
    }
    await t.close();
  }
});

check('touch scrolls under a finger on a phone, and a tap still plays', async () => {
  // A slow computer needs longer to draw a swipe than the short pause that tells a swipe from a hold, so that pause is stretched here.
  const slow = () => { const set = window.setTimeout; window.setTimeout = (fn, ms, ...a) => set(fn, ms === 120 ? 900 : ms, ...a); };
  const t = await open('/touch/', { viewport: PHONE, context: FINGER, init: slow }); await begin(t.page);
  await t.page.evaluate(() => { window.__fired = 0; const f = __hf.fx.fire.bind(__hf.fx); __hf.fx.fire = (...a) => { window.__fired++; return f(...a); }; });
  const scene = () => t.page.evaluate(() => __hf.engine.sceneIdx ?? document.querySelector('.tpad.on .pn')?.textContent);
  for (const sel of ['.tpad:nth-child(10)', '.one', '.gest', '.rib']) {
    const before = await scene(), p = await spot(t, sel), dy = sel === '.rib' ? 160 : -160,   // the sliders are at the end of the page
      top = await t.page.evaluate(scrolled), v = await t.page.evaluate(() => document.querySelector('.rib').style.getPropertyValue('--v'));
    const f = await finger(t, p, { dy }); await f.up(); await wait(120);
    ok(Math.abs(await t.page.evaluate(scrolled) - top) > 60, 'a swipe that starts on ' + sel + ' does not scroll the page');
    const s = await t.page.evaluate(() => ({ fired: __fired, layers: Object.values(__hf.rack.L).filter(l => l.on).length, held: document.querySelectorAll('.gest.on').length, v: document.querySelector('.rib').style.getPropertyValue('--v') }));
    ok(!s.fired && !s.layers && !s.held && s.v === v && await scene() === before, 'the swipe on ' + sel + ' also played something');
  }
  await (await finger(t, await spot(t, '.tpad:nth-child(10)'))).up(); await wait(150);
  ok(await t.page.evaluate(() => __hf.rack.L.choir.on), 'a tap on a layer does not switch it on');
  await (await finger(t, await spot(t, '.one'))).up(); await wait(150);
  const n = await t.page.evaluate(() => __fired); ok(n === 1, `one tap on a one-shot played it ${n} times`);
  const f = await finger(t, await spot(t, '.gest'), { hold: 1300 }); ok(await t.page.evaluate(() => document.querySelector('.gest').classList.contains('on')), 'holding a gesture button does nothing');
  await f.up(); await wait(100); ok(await t.page.evaluate(() => !document.querySelector('.gest').classList.contains('on')), 'a gesture stays on after the finger lifts');
  const p = await spot(t, '.rib'), drag = await finger(t, p, { dx: 60 }); await drag.up();
  const v = await t.page.evaluate(() => { const r = document.querySelector('.rib'); return [+r.style.getPropertyValue('--v'), 60 / r.getBoundingClientRect().width + .5]; });
  ok(near(...v, .05), `a sideways drag set the slider to ${v[0]}, not ${v[1].toFixed(2)}`);
  clean(t); await t.close();
});

check('touch plays the moment a finger lands on an iPad', async () => {
  const t = await open('/touch/', { viewport: IPAD, context: { hasTouch: true } }); await begin(t.page);
  const ways = await t.page.evaluate(() => [...document.querySelectorAll('.tpad, .one, .gest, .rib, .xy, #orb')].filter(e => getComputedStyle(e).touchAction !== 'none').map(e => e.className || e.id));
  ok(!ways.length, 'the page can scroll away under a finger on: ' + ways.join(', '));
  const f = await finger(t, await spot(t, '.tpad:nth-child(10)')); await wait(60);
  ok(await t.page.evaluate(() => __hf.rack.L.choir.on), 'the pad waits for the finger to lift'); await f.up(); await wait(100);
  ok(await t.page.evaluate(() => __hf.rack.L.choir.on), 'lifting the finger switched the pad off again');
  await t.close();
});

/* ---------- touch: keyboard, screen readers, reduced motion ---------- */
check('touch can be played from a keyboard', async () => {
  const t = await open('/touch/', { viewport: IPAD });
  ok(await t.page.evaluate(() => document.getElementById('app').inert), 'the instrument can be tabbed into behind the start screen');
  await begin(t.page); const { page } = t, st = fn => page.evaluate(fn);
  ok(!await st(() => document.getElementById('app').inert), 'the instrument stays out of reach after Begin');
  const layer = page.locator('.tpad', { hasText: 'Choir' }); await layer.focus(); await page.keyboard.press('Enter');
  ok(await st(() => __hf.rack.L.choir.on) && await layer.getAttribute('aria-pressed') === 'true', 'Enter on a layer does not switch it on');
  await page.keyboard.press('Space'); ok(!await st(() => __hf.rack.L.choir.on), 'Space does not switch it off again');
  await page.keyboard.press('x'); ok(await st(() => __hf.rack.L.choir.on), 'the X shortcut stopped working');
  const g = page.locator('.gest', { hasText: 'Swell' }); await g.focus(); await page.keyboard.down('Enter');
  ok(await g.getAttribute('aria-pressed') === 'true', 'Enter does not hold Swell'); await page.keyboard.up('Enter');
  ok(await g.getAttribute('aria-pressed') === 'false', 'Swell stays on after Enter is let go');
  await st(() => document.querySelector('[data-tab=mix]').click());
  const level = page.getByRole('slider', { name: 'Level' }); await level.focus(); await page.keyboard.press('ArrowLeft');
  ok(near(await st(() => __hf.engine.volume), .75, .001) && await level.getAttribute('aria-valuenow') === '75', 'the arrow keys do not move Level');
  const now = () => st(() => { const { engine: E, fx } = __hf; return { Width: E.spread ?? 0, Reverb: E.xy.y, Heat: fx.heat, Echo: fx.echo, 'Orb turn': fx.spot.lon, 'Orb brightness': E.xy.x }; });
  for (const name of ['Width', 'Reverb', 'Heat', 'Echo', 'Orb turn', 'Orb brightness']) {
    const s = page.getByRole('slider', { name, exact: true }); await s.focus(); const v = await s.inputValue(), was = await now();
    await page.keyboard.press(+v > 50 ? 'ArrowLeft' : 'ArrowRight'); await wait(500);
    const is = await now(), changed = Object.keys(is).filter(k => !near(is[k], was[k], .001));
    ok(await s.inputValue() !== v && changed.join() === name, `the ${name} slider changed: ${changed.join() || 'nothing'}`);
  }
  clean(t); await t.close();
});

check('touch is calm when reduced motion is on, and moves when it is off', async () => {
  for (const reducedMotion of ['reduce', 'no-preference']) {
    const t = await open('/touch/', { viewport: { width: 420, height: 420 }, context: { reducedMotion } }); await begin(t.page);
    const s = await t.page.evaluate(async () => {
      const V = __hf.visual, draw = V.frame.bind(V), gl = V.gl, set = gl.uniform1f.bind(gl); let frames = 0, depth = 0, strikes = 0;
      __hf.engine.pulseOn = true; __hf.engine.ctl.pulseDepth = .6;
      V.frame = (...a) => { frames++; return draw(...a); }; gl.uniform1f = (u, v) => { if (u === V.u.uPDepth) depth = Math.max(depth, v); set(u, v); };
      const strike = V.strike.bind(V); V.strike = e => { strikes++; strike(e); };
      __hf.engine.onBell({ h: 3, vel: .8, pan: 0 });
      let css = 0; for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 50)); css = Math.max(css, Math.abs(parseFloat(document.documentElement.style.getPropertyValue('--pulse')) || 0)); }
      return { rate: frames / 1.5, depth, strikes, css };
    });
    if (reducedMotion === 'reduce') ok(s.rate <= 11 && !s.depth && !s.strikes && !s.css, 'still moving: ' + JSON.stringify(s));
    else ok(s.strikes && s.css > .05, 'the light no longer moves with the pulse: ' + JSON.stringify(s));
    await t.close();
  }
});

check('touch small text is easy to read, and leads to the other pages', async () => {
  const t = await open('/touch/', { viewport: PHONE, context: FINGER });
  const links = sel => t.page.evaluate(sel => [...document.querySelectorAll(sel + ' a')].map(a => [a.textContent.trim(), a.getAttribute('href'), a.target, a.rel].join(' | ')), sel);
  const book = 'Book a sound healing session | https://www.anandavibration.com/book | _blank | noopener', pages = ['Harmonic Field | / |  | ', 'Sky drone | /sky/ |  | '];
  const gate = await links('#gate'), mix = await links('[data-pane=mix]');
  for (const l of [...pages, book]) { ok(gate.includes(l), 'missing on the start screen: ' + l); ok(mix.includes(l), 'missing under Mix: ' + l); }
  const dim = () => t.page.evaluate(() => {
    const lum = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const back = lum([24, 20, 20]);   // the brightest the dark background gets behind small text
    return [...document.querySelectorAll('body *')].filter(e => e.checkVisibility?.() && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest('.gate .begin, #begin, .chip[aria-pressed=true]'))
      .map(e => [e.textContent.trim().slice(0, 24), getComputedStyle(e).color.match(/[\d.]+/g).map(Number)]).filter(([, c]) => (lum(c) + .05) / (back + .05) < 4.5 && c[3] !== 0).map(([n, c]) => n + ' ' + c);
  });
  let bad = await dim(); ok(!bad.length, 'too faint on the start screen: ' + bad.join(', '));
  await begin(t.page); await wait(1300); bad = await dim(); ok(!bad.length, 'too faint while playing: ' + bad.join(', '));
  await t.close();
});

/* ---------- studio: controllers ---------- */
check('studio tells a resting knob from an encoder, and lets go of an unplugged pad', async () => {
  const t = await open('/studio/', { init: () => {
    const input = id => ({ id, name: 'Keys ' + id, state: 'connected', onmidimessage: null });
    const a = window.__midi = { inputs: new Map([['a', input('a')], ['b', input('b')]]), onstatechange: null };
    a.send = (id, ...data) => a.inputs.get(id)?.onmidimessage?.({ data }); navigator.requestMIDIAccess = async () => a;
  } });
  await begin(t.page);
  await t.page.evaluate(() => document.getElementById('midi').click()); await soon(t, 'no controller found', () => /Keys a/.test(document.getElementById('midi-dev').textContent));
  const knobs = await t.page.evaluate(() => {
    const { engine: E } = __hf, cc = (n, ...vals) => vals.forEach(v => __midi.send('a', 0xb0, n, v)), out = {};
    cc(20, 0, 0, 0, ...Array.from({ length: 16 }, (_, i) => Math.min(127, (i + 1) * 8))); out.plain = E.ctl.pulseRate;     // a plain knob, resting at 0 first
    const d = E.ctl.pulseDepth; cc(21, 1, 1, 1, 1, 1, 1); out.right = E.ctl.pulseDepth - d;                                  // an encoder turned right
    const s = E.ctl.beatLevel; cc(22, 5, 9); cc(23, 127, 127, 127, 127, 127, 127, 127, 127); out.left = E.ctl.beatLevel - s; // another turned left
    return out;
  });
  ok(knobs.plain > .97, `a plain knob turned all the way up reads ${knobs.plain.toFixed(2)}`);
  ok(knobs.right > .02, 'an encoder turned right does nothing'); ok(knobs.left < -.02, 'an encoder turned left does nothing');
  const down = () => t.page.evaluate(() => [...document.querySelectorAll('.gpad.down')].map(e => e.textContent.match(/Swell|Submerge/)?.[0]).join());
  await t.page.evaluate(() => { const pads = [...document.querySelectorAll('.gpad')], note = n => [48, 49, 50, 51, 44, 45, 46, 47, 40, 41, 42, 43, 36, 37, 38, 39][pads.findIndex(p => p.textContent.includes(n))];
    __midi.send('a', 0x90, note('Swell'), 100); __midi.send('b', 0x90, note('Submerge'), 100); });
  ok(await down() === 'Swell,Submerge', 'pads held on a controller show as: ' + await down());
  await t.page.evaluate(() => { __midi.inputs.delete('a'); __midi.onstatechange(); });
  ok(await down() === 'Submerge', 'after unplugging one controller these are held: ' + await down());
  clean(t); await t.close();
});
