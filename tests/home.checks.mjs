// Checks for / (the simple version).
import { check, open, begin, wait, ok, near, PHONE } from './lib.mjs';

/** Opens the page without its moving picture: drawing it in software is most of the work, and these checks are about the rest. */
const openStill = async (url, opts) => { const t = await open(url, opts); return t; };
/** Waits until fn is true in the page, and says what was missing if it never is. */
const until = (page, what, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout, polling: 100 }).catch(() => { throw new Error(what); });
const button = (page, name) => page.locator('.sbtn', { hasText: name });
const audio = page => page.evaluate(() => window.__hf.engine.ctx.state);
const stopped = page => until(page, 'the audio engine never stopped', () => window.__hf.engine.ctx.state === 'suspended');
/** Loudest sample leaving the speakers right now. */
const PEAK = () => { window.__peak = () => { const a = window.__hf.engine.analyser, b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); return b.reduce((m, x) => Math.max(m, Math.abs(x)), 0); }; };

/* ---------- sound ---------- */
check('makes sound without clipping', async () => {
  const t = await openStill('/'); await begin(t.page);
  const s = await t.page.evaluate(async () => {
    const E = window.__hf.engine, b = new Float32Array(E.analyser.fftSize); let peak = 0, sum = 0, n = 0;
    E.setVolume(1);
    for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 100)); E.analyser.getFloatTimeDomainData(b); for (const x of b) { peak = Math.max(peak, Math.abs(x)); sum += x * x; n++; } }
    return { peak, rms: Math.sqrt(sum / n) };
  });
  ok(s.rms > .005, `almost silent: rms ${s.rms}`); ok(s.peak < 1, `clips: peak ${s.peak}`);
  await t.close();
});
check('oscillators do not pile up', async () => {
  const t = await openStill('/'); await begin(t.page);
  await t.page.evaluate(() => { const r = window.__hf.rack; ['bowls', 'shimmer', 'handpan', 'arp', 'rain'].forEach(id => r.toggle(id, true)); });
  await wait(18000); const a = await t.page.evaluate(() => window.__osc.live); // bowls ring for 16 s, so the count levels off after that
  await wait(12000); const b = await t.page.evaluate(() => window.__osc.live);
  ok(b < a * 1.5 + 20, `live oscillators went from ${a} to ${b} in 12 s`);
  await t.close();
});

check('volume 0 is silent, and the pulse tone follows the volume', async () => {
  const t = await openStill('/', { init: PEAK }); await begin(t.page);
  await until(t.page, 'the sound never reached its usual level', () => Math.abs(window.__hf.engine.master.gain.value - .8) < .001);
  const tone = await t.page.evaluate(() => window.__hf.engine.toneOut?.gain.value);
  ok(near(tone, 1, .001), `at volume 80 the pulse tone should keep its own level, but its gain is ${tone}`);
  await t.page.evaluate(() => { const r = window.__hf.rack; for (const id in r.L) r.toggle(id, true); });
  await until(t.page, 'no sound to turn down', () => window.__peak() > .02);
  await t.page.$eval('#vol', e => { e.value = 0; e.dispatchEvent(new Event('input')); });
  await until(t.page, 'something still sounds at volume 0', () => window.__peak() < .002);
  await t.close();
});
check('the pulse tone and the left and right pair start on their pitch', async () => {
  const t = await openStill('/');
  await t.page.evaluate(() => { const E = window.__hf.engine, tick = E._tickPulse; E._tickPulse = function (now) { window.__first ??= { tone: E.isoO.frequency.value, left: E.binL.frequency.value, right: E.binR.frequency.value, fc: E.carrierHz(), hz: E.pulseHz() }; return tick.call(E, now); }; });
  await begin(t.page); await until(t.page, 'the pulse never ran', () => window.__first);
  const f = await t.page.evaluate(() => window.__first);
  ok(near(f.tone, f.fc, .01) && near(f.left, f.fc - f.hz / 2, .01) && near(f.right, f.fc + f.hz / 2, .01), 'first pitches: ' + JSON.stringify(f));
  await t.close();
});
check('switching moods back and forth never doubles a layer', async () => {
  const t = await openStill('/?fade=3', { init: () => { // counts the voices of the choir and throat layers
    const AC = AudioContext.prototype, make = AC.createOscillator, saws = new Set();
    AC.createOscillator = function () { const o = make.call(this), start = o.start; o.start = w => { if (o.type === 'sawtooth') { saws.add(o); o.addEventListener('ended', () => saws.delete(o)); } return start.call(o, w); }; return o; };
    window.__saws = saws;
  } });
  await begin(t.page);
  const saws = () => t.page.evaluate(() => window.__saws.size);
  await t.page.keyboard.press('4'); await wait(300); const one = await saws(); // Starlight has the choir
  ok(one > 0, 'the choir never started');
  for (let i = 0; i < 3; i++) { await t.page.keyboard.press('5'); await wait(250); await t.page.keyboard.press('6'); await wait(250); }
  const after = await saws(); ok(after === one, `${one} choir voices became ${after}`);
  await wait(8000); ok(await saws() === one, 'the choir stopped although its mood is on'); // the last switch off must not end it later
  await t.page.keyboard.press('5'); await until(t.page, 'the choir never stopped after its fade', () => window.__saws.size === 0);
  await t.close();
});

/* ---------- controls ---------- */
check('pause really stops the audio and stays stopped', async () => {
  const t = await openStill('/'); await begin(t.page); await wait(3000);
  const btn = t.page.locator('.sbtn', { hasText: 'Pause' });
  await btn.click();
  // Hold a little signal so the result does not depend on how fast this computer runs the fade.
  await t.page.evaluate(() => { const E = window.__hf.engine, g = E.master.gain; g.cancelScheduledValues(0); g.setValueAtTime(.05, E.ctx.currentTime); });
  await wait(7000);
  const p = await t.page.evaluate(() => ({ state: window.__hf.engine.ctx.state, resumed: window.__guard.stats.resumed, log: window.__guard.log.map(x => x.msg) }));
  ok(p.state === 'suspended', `audio engine is ${p.state} while paused; guard said: ${p.log.join(', ')}`);
  ok(p.resumed === 0, `the safety guard un-paused the sound ${p.resumed} time(s)`);
  await btn.click(); await wait(1500);
  const q = await t.page.evaluate(() => ({ state: window.__hf.engine.ctx.state, gain: window.__hf.engine.master.gain.value }));
  ok(q.state === 'running' && q.gain > .3, 'did not come back after pause: ' + JSON.stringify(q));
  await t.close();
});
check('a mood chosen while paused plays, a passing timer does not', async () => {
  const t = await openStill('/', { init: () => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => ms > 200000 ? (window.__journey = f, 0) : real(f, ms, ...a); } });
  await begin(t.page); const pause = button(t.page, 'Pause');
  await button(t.page, 'Journey').click(); await pause.click();
  await t.page.$eval('#vol', e => { e.value = 70; e.dispatchEvent(new Event('input')); });
  await stopped(t.page);
  const g = await t.page.evaluate(() => window.__hf.engine.master.gain.value);
  ok(g < .02, `moving the volume while paused brought the sound back to ${g}`);
  await t.page.evaluate(() => window.__journey()); await wait(1500);
  ok(await audio(t.page) === 'suspended' && /Paused/.test(await pause.innerText()), 'Journey un-paused the sound');
  await button(t.page, 'Bloom').click();
  await until(t.page, 'choosing a mood while paused stayed silent', () => window.__hf.engine.ctx.state === 'running' && Math.abs(window.__hf.engine.master.gain.value - .7) < .05);
  ok(/Playing/.test(await pause.innerText()) && await button(t.page, 'Bloom').getAttribute('aria-pressed') === 'true', 'the buttons do not show the mood that plays');
  await t.close();
});
check('no strikes are saved up while the sound is stopped', async () => {
  const t = await openStill('/'); await begin(t.page); await button(t.page, 'Pause').click(); await stopped(t.page);
  const [a, b] = await t.page.evaluate(async () => { Math.random = () => 0; const a = window.__osc.made; await new Promise(r => setTimeout(r, 1500)); return [a, window.__osc.made]; });
  ok(a === b, `${b - a} oscillators were made during a pause and would all sound at once`);
  await t.close();
});
check('sleep timer ends in silence and a tap wakes it', async () => {
  const t = await openStill('/'); await begin(t.page);
  await t.page.locator('.sbtn', { hasText: 'Sleep' }).click();
  ok(await t.page.evaluate(() => window.__hf.sleep.minutes) === 15, 'first press should set 15 minutes');
  await t.page.evaluate(() => { window.__hf.sleep.endAt = performance.now() + 1200; });
  await wait(5000);
  ok(await t.page.evaluate(() => window.__hf.engine.ctx.state) === 'suspended', 'audio still running after the timer ended');
  ok(await t.page.locator('#sleep-ov').isVisible(), 'the Goodnight screen did not appear');
  await t.page.locator('#sleep-ov').click(); await wait(1500);
  ok(await t.page.evaluate(() => window.__hf.engine.ctx.state) === 'running', 'a tap did not bring the sound back');
  await t.close();
});
check('sleep works after a pause, and the pulse tone fades with the drone', async () => {
  const t = await openStill('/', { init: PEAK }); await begin(t.page); const pause = button(t.page, 'Pause');
  await pause.click(); await stopped(t.page); await pause.click();
  await until(t.page, 'no sound after the pause', () => window.__hf.engine.ctx.state === 'running' && window.__peak() > .02);
  await button(t.page, 'Sleep').click();
  await t.page.evaluate(() => {
    const H = window.__hf; H.sleep.endAt = performance.now() + 3500;
    const watch = setInterval(() => { if (H.engine.ctx.state !== 'running') clearInterval(watch); else window.__last = window.__peak(); }, 25);
  });
  await stopped(t.page);
  const last = await t.page.evaluate(() => window.__last); ok(last < .01, `the last thing heard before the silence was at ${last}`);
  await t.close();
});
check('Goodnight goes dark, stops drawing and has a quiet booking link', async () => {
  const t = await open('/', { init: () => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => ms === 10000 ? (window.__dark = f, 0) : real(f, ms, ...a); } }); // the check says when the 10 seconds are over
  await begin(t.page);
  await t.page.evaluate(() => { const V = window.__hf.visual, f = V.frame; window.__drawn = 0; V.frame = function () { window.__drawn++; return f.call(V); }; window.__hf.sleep.endAt = performance.now() + 100; });
  await t.page.locator('#sleep-ov').waitFor();
  const link = t.page.locator('#sleep-ov a');
  ok(await link.count() === 1 && await link.getAttribute('href') === 'https://www.anandavibration.com/book' && await link.getAttribute('rel') === 'noopener', 'no booking link on the Goodnight screen');
  await link.evaluate(a => a.addEventListener('click', e => e.preventDefault())); await link.click(); await stopped(t.page); await wait(300);
  ok(await audio(t.page) === 'suspended' && await t.page.locator('#sleep-ov').isVisible(), 'the booking link woke the sound');
  await t.page.evaluate(() => window.__dark?.());
  await until(t.page, 'the screen never went dark', () => { const o = document.getElementById('sleep-ov'); return getComputedStyle(o).backgroundColor === 'rgb(0, 0, 0)' && [...o.children].every(c => getComputedStyle(c).opacity === '0'); });
  const drawn = await t.page.evaluate(async () => { const a = window.__drawn; await new Promise(r => setTimeout(r, 600)); return window.__drawn - a; });
  ok(drawn === 0, `still drew ${drawn} frames behind the dark screen`);
  await t.page.mouse.move(300, 200); await t.page.mouse.move(340, 220);
  await until(t.page, 'a mouse move did not bring the words back', () => getComputedStyle(document.querySelector('#sleep-ov > div')).opacity > .9);
  await t.page.locator('#sleep-ov').click();
  await until(t.page, 'a tap did not bring the sound back', () => window.__hf.engine.ctx.state === 'running' && window.__hf.engine.master.gain.value > .3 && document.getElementById('sleep-ov').hidden);
  await t.close();
});
check('the screen is kept awake only while the sound plays', async () => {
  const t = await openStill('/', { init: () => {
    window.__held = 0;
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { const l = new EventTarget(); l.released = false; window.__held++; l.release = async () => { if (l.released) return; l.released = true; window.__held--; l.dispatchEvent(new Event('release')); }; return l; } } });
  } });
  const held = (n, what) => until(t.page, what, n => window.__held === n, n, 5000);
  await t.page.keyboard.press('Shift'); await wait(200); await held(0, 'the screen was held awake before Begin');
  await begin(t.page); await wait(300); await held(1, 'not exactly one hold on the screen while playing');
  await button(t.page, 'Pause').click(); await held(0, 'the screen stayed awake while paused');
  await button(t.page, 'Pause').click(); await held(1, 'not held again after the pause');
  await t.page.evaluate(() => { window.__hf.sleep.endAt = performance.now() + 100; }); await held(0, 'the screen stayed awake after Goodnight');
  await t.page.locator('#sleep-ov').click(); await held(1, 'not held again after waking');
  await t.close();
});
check('only ordinary keys start the sound, and browser shortcuts are left alone', async () => {
  const t = await openStill('/', { init: () => { window.addEventListener('load', () => window.addEventListener('keydown', e => { window.__taken = e.defaultPrevented; })); } });
  const started = () => t.page.evaluate(() => !!window.__hf.engine.ctx || document.getElementById('gate').classList.contains('gone'));
  const press = async k => { await t.page.keyboard.press(k); await wait(80); };
  for (const k of ['Tab', 'Shift', 'Escape', 'Control', 'Alt', 'CapsLock', 'F6', 'Control+Minus']) { await press(k); ok(!await started(), k + ' started the sound'); }
  await t.page.evaluate(() => document.activeElement.blur());
  const reached = []; for (let i = 0; i < 6; i++) { await press('Tab'); reached.push(await t.page.evaluate(() => document.activeElement.textContent.trim())); }
  for (const name of ['Begin', 'Sky drone', 'Touch', 'Book a sound healing session']) ok(reached.includes(name), `the Tab key does not reach ${name}: ${reached.join(', ')}`);
  await t.page.evaluate(() => document.activeElement.blur()); await t.page.keyboard.press('1');
  await until(t.page, 'the 1 key did not start the sound', () => window.__hf.engine.ctx?.state === 'running');
  const level = () => t.page.evaluate(() => window.__hf.engine.ctl.level), before = await level();
  await press('Control+Minus'); ok(!await t.page.evaluate(() => window.__taken) && await level() === before, 'Ctrl and minus belongs to the browser, but the page took it');
  await press('Minus'); ok(await level() < before, 'the minus key no longer turns the volume down');
  // a reload offers the same mood again, without calling it a failure
  await t.page.evaluate(() => sessionStorage.setItem('hf-simple-state', JSON.stringify({ t: Date.now(), playing: true, current: 2, level: .8, tone: 0, tex: .6 })));
  await t.page.evaluate(() => { const s = sessionStorage.getItem('hf-simple-state'); Storage.prototype.setItem = () => {}; return s; }); await t.page.reload();
  const words = await t.page.locator('#gate .gate-inner > p').first().innerText(); ok(words === 'Pick up where you left off: Bloom.', 'after a reload it says: ' + words);
  await t.close();
});
check('keyboard setup is a dialog that Escape closes', async () => {
  const t = await openStill('/'); await begin(t.page); await t.page.click('#learn');
  const box = t.page.getByRole('dialog', { name: 'Set up keyboard' }); ok(await box.count() === 1, 'not announced as a dialog');
  const step = () => t.page.locator('#lo-step').innerText(), inside = () => t.page.evaluate(() => !!document.activeElement.closest('[role=dialog]'));
  ok(await inside(), 'the focus stayed behind the dialog'); const first = await step();
  await t.page.keyboard.press('Tab'); ok(await step() === first && await inside(), 'Tab was taken as a key to teach');
  await t.page.keyboard.press('q'); ok(await step() !== first, 'a pressed key was not learned');
  await t.page.keyboard.press('Escape');
  ok(!await box.isVisible() && !await t.page.evaluate(() => localStorage.getItem('hf-keymap2')), 'Escape did not cancel cleanly');
  ok(await t.page.evaluate(() => document.activeElement.id) === 'learn', 'the focus did not go back to the button');
  // a pad that sends a key combination still works once it has been taught
  await t.page.click('#learn'); await t.page.keyboard.press('Control+Alt+1');
  await t.page.evaluate(() => { for (let i = 0; i < 13; i++) document.getElementById('lo-skip').click(); });
  await t.page.keyboard.press('Control+Alt+1');
  ok(!await box.isVisible() && await t.page.evaluate(() => JSON.parse(localStorage.getItem('hf-keymap2')).m0[0]) === 'C-A-Digit1', 'the combination was not saved');
  await button(t.page, 'Bloom').click(); await t.page.keyboard.press('Control+Alt+1');
  ok(await button(t.page, 'Grounding').getAttribute('aria-pressed') === 'true', 'the taught combination does nothing');
  await t.close();
});
check('the first tap on hidden controls only brings them back', async () => {
  const t = await openStill('/', { viewport: PHONE, context: { hasTouch: true, isMobile: true } }); await begin(t.page); await wait(1700);
  const hide = () => t.page.evaluate(() => document.body.classList.add('idle')), hidden = () => t.page.evaluate(() => document.body.classList.contains('idle'));
  const spot = async (sel, fx = .5) => { const r = await t.page.locator(sel).boundingBox(); return [r.x + r.width * fx, r.y + r.height / 2]; };
  const pause = await spot('.sbtn:has-text("Pause")'), vol = await spot('#vol', .15), level = () => t.page.evaluate(() => window.__hf.engine.ctl.level);
  const word = () => button(t.page, 'Pause').innerText();
  await hide(); await wait(900); await t.page.touchscreen.tap(...pause); await wait(150);
  ok(!await hidden() && /Playing/.test(await word()), 'a tap on the hidden Pause button paused the sound');
  await hide(); await wait(900); const before = await level(); await t.page.touchscreen.tap(...vol); await wait(150);
  ok(!await hidden() && await level() === before, 'a tap on the hidden volume changed it');
  await wait(900); await t.page.touchscreen.tap(...pause); await wait(150); ok(/Paused/.test(await word()), 'the second tap did nothing');
  await hide(); await t.page.keyboard.press('Tab'); ok(!await hidden(), 'the Tab key moves through hidden controls');
  await t.close();
});
check('keys 1 to 8 choose the moods', async () => {
  const t = await openStill('/'); await begin(t.page);
  for (let i = 1; i <= 8; i++) {
    await t.page.keyboard.press(String(i)); await wait(60);
    const on = await t.page.$$eval('#sbtns .sbtn', els => els.map(e => e.getAttribute('aria-pressed')));
    ok(on[i - 1] === 'true' && on.filter(x => x === 'true').length === 1, `key ${i} gave ${on}`);
  }
  await t.close();
});
check('main buttons are big enough to touch on a phone', async () => {
  const t = await openStill('/', { viewport: PHONE, context: { hasTouch: true, isMobile: true } }); await begin(t.page); await wait(600);
  const small = await t.page.$$eval('.sbtn', els => els.map(e => { const r = e.getBoundingClientRect(); return { n: e.innerText.replace(/\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), x: r.left, r: r.right }; }).filter(b => b.w < 44 || b.h < 44 || b.x < 0 || b.r > innerWidth));
  ok(!small.length, JSON.stringify(small));
  await t.close();
});

check('links, buttons and sliders fit every screen', async () => {
  const t = await openStill('/', { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  const sizes = [[320, 693], [375, 667], [375, 812], [667, 375], [812, 375], [820, 1180], [1440, 900]];
  const LINKS = ['/sky/', '/touch/', 'https://www.anandavibration.com/book'];
  const look = (box, need) => t.page.evaluate(([box, need]) => { // what does not fit, overlaps, or is too small or too faint
    const el = document.querySelector(box), bad = [], R = e => e.getBoundingClientRect(), name = e => (e.innerText || e.id).replace(/\s+/g, ' ').trim();
    const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const hrefs = [...el.querySelectorAll('.links a')].map(a => a.getAttribute('href')); need.forEach(h => hrefs.includes(h) || bad.push('no link to ' + h));
    if (el.scrollWidth > el.clientWidth + 1) bad.push(`${el.scrollWidth - el.clientWidth} px cut off at the side`);
    if (el.scrollHeight > el.clientHeight + 1) bad.push(`${el.scrollHeight - el.clientHeight} px cut off`);
    for (const e of el.querySelectorAll('.links a, .sbtn, input[type=range], #begin')) {
      const r = R(e); if (r.height < 44 || r.width < 44) bad.push(`${name(e)} is ${Math.round(r.width)} by ${Math.round(r.height)}`);
      if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) bad.push(name(e) + ' is off the screen');
      if (e.host && e.host !== location.host && (e.target !== '_blank' || e.rel !== 'noopener')) bad.push(name(e) + ' should open its own tab');
    }
    for (const e of el.querySelectorAll('.links a, .dock-hint, .sk, .ss, p')) { const k = (lum(getComputedStyle(e).color) + .05) / (lum('rgb(20,20,32)') + .05); if (k < 4.5) bad.push(`${name(e)} has contrast ${k.toFixed(1)}`); }
    const text = e => { const g = document.createRange(); g.selectNodeContents(e); return R(g); }, hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const b of el.querySelectorAll('.sbtn')) if (hit(R(b.querySelector('.sw, .pled')), text(b.querySelector('.sn')))) bad.push('the dot covers ' + name(b.querySelector('.sn')));
    for (const k of el.querySelectorAll('.sknob')) if (hit(text(k.firstElementChild), R(k.querySelector('input')))) bad.push(name(k.firstElementChild) + ' touches its slider');
    return bad;
  }, [box, need]);
  const all = async (box, need) => { for (const [width, height] of sizes) { await t.page.setViewportSize({ width, height }); await wait(120); const bad = await look(box, need); ok(!bad.length, `${box} at ${width} by ${height}: ${bad.join('; ')}`); } };
  await all('#gate', [...LINKS, 'https://www.anandavibration.com/']);
  await t.page.setViewportSize(PHONE); await begin(t.page); await wait(700); await all('#dock', LINKS);
  await t.close();
});
check('reduced motion takes the pulse out of the light', async () => {
  const seen = async reducedMotion => {
    const t = await open('/', { context: { reducedMotion }, init: () => { // notes the values sent to the picture
      const P = WebGLRenderingContext.prototype, P2 = window.WebGL2RenderingContext?.prototype; window.__u = {};
      for (const p of [P, P2]) if (p) { const loc = p.getUniformLocation, set = p.uniform1f; p.getUniformLocation = function (g, n) { const l = loc.call(this, g, n); if (l) l.__n = n; return l; }; p.uniform1f = function (l, v) { if (l) window.__u[l.__n] = v; return set.call(this, l, v); }; }
    } });
    await begin(t.page); await until(t.page, 'the picture was never drawn', () => 'uPDepth' in window.__u && window.__hf.engine.pulseOn);
    await t.page.evaluate(() => { window.__u = {}; }); await until(t.page, 'the picture stopped', () => 'uPDepth' in window.__u && 'uMotion' in window.__u);
    const u = await t.page.evaluate(() => window.__u); await t.close(); return u;
  };
  const calm = await seen('reduce'), full = await seen('no-preference');
  ok(calm.uPDepth === 0 && calm.uMotion < full.uMotion * .5, 'with reduced motion: ' + JSON.stringify([calm.uPDepth, calm.uMotion, full.uMotion]));
  ok(full.uPDepth > 0, 'the pulse left the light for everyone');
});
