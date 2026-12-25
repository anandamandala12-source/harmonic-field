// Checks every page must pass.
import { check, open, begin, wait, ok, PHONE } from './lib.mjs';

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

