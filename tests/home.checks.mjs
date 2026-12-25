// Checks for / (the simple version).
import { check, open, begin, wait, ok, PHONE } from './lib.mjs';

/* ---------- sound ---------- */
check('makes sound without clipping', async () => {
  const t = await open('/'); await begin(t.page);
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
  const t = await open('/'); await begin(t.page);
  await t.page.evaluate(() => { const r = window.__hf.rack; ['bowls', 'shimmer', 'handpan', 'arp', 'rain'].forEach(id => r.toggle(id, true)); });
  await wait(18000); const a = await t.page.evaluate(() => window.__osc.live); // bowls ring for 16 s, so the count levels off after that
  await wait(12000); const b = await t.page.evaluate(() => window.__osc.live);
  ok(b < a * 1.5 + 20, `live oscillators went from ${a} to ${b} in 12 s`);
  await t.close();
});

/* ---------- controls ---------- */
check('pause really stops the audio and stays stopped', async () => {
  const t = await open('/'); await begin(t.page); await wait(3000);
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
check('sleep timer ends in silence and a tap wakes it', async () => {
  const t = await open('/'); await begin(t.page);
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
check('keys 1 to 8 choose the moods', async () => {
  const t = await open('/'); await begin(t.page);
  for (let i = 1; i <= 8; i++) {
    await t.page.keyboard.press(String(i)); await wait(60);
    const on = await t.page.$$eval('#sbtns .sbtn', els => els.map(e => e.getAttribute('aria-pressed')));
    ok(on[i - 1] === 'true' && on.filter(x => x === 'true').length === 1, `key ${i} gave ${on}`);
  }
  await t.close();
});
check('main buttons are big enough to touch on a phone', async () => {
  const t = await open('/', { viewport: PHONE, context: { hasTouch: true, isMobile: true } }); await begin(t.page); await wait(600);
  const small = await t.page.$$eval('.sbtn', els => els.map(e => { const r = e.getBoundingClientRect(); return { n: e.innerText.replace(/\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), x: r.left, r: r.right }; }).filter(b => b.w < 44 || b.h < 44 || b.x < 0 || b.r > innerWidth));
  ok(!small.length, JSON.stringify(small));
  await t.close();
});

