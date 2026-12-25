// Checks for /sky/.
import { check, open, wait, ok } from './lib.mjs';

/* ---------- sky ---------- */
check('sky plays with live weather and with the feed down', async () => {
  for (const weather of ['ok', 'down']) {
    const t = await open('/sky/', { weather }); await wait(500);
    await t.page.click('#play'); await wait(800);
    ok(await t.page.evaluate(() => window.__osc.live) >= 13, 'no drone started, weather ' + weather);
    const status = await t.page.textContent('#status');
    ok(weather === 'ok' ? !status : /unavailable/.test(status), `status line was "${status}" with weather ${weather}`);
    ok(!t.problems.length, t.problems.join(' | '));
    await t.close();
  }
});

