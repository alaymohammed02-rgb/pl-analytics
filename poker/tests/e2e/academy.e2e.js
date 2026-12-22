'use strict';
// Browser test of the academy page on an emulated Android phone (Pixel 7, Chromium).
// Run: node learn/build.js && node tests/e2e/academy.e2e.js
const path = require('path');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const FILE = 'file://' + path.join(__dirname, '..', '..', 'learn', 'dist', 'poker-academy.html');

(async () => {
  const browser = await chromium.launch();
  const results = [];
  const check = (name, fn) => Promise.resolve().then(fn).then(() => results.push(['PASS', name]), (e) => results.push(['FAIL', name + ': ' + e.message]));
  try {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) errs.push(m.text()); });
    await page.route('**/fonts.g*/**', (r) => r.abort()); // no external network in tests
    await page.goto(FILE);
    await check('lessons render', async () => { await page.waitForSelector('#lesson h2'); });
    await check('all 11 lessons can be completed', async () => {
      for (let i = 0; i < 11; i++) await page.click('[data-finish]');
      await page.goto(FILE + '#lessons');
      assert.match(await page.textContent('#progress-text'), /11 من 11/);
    });
    await check('every quiz type answers and explains', async () => {
      await page.goto(FILE + '#quiz');
      for (const t of ['handName', 'whoWins', 'starting', 'outs', 'potOdds']) {
        await page.click(`[data-qt="${t}"]`);
        await page.locator('[data-ans]').first().click();
        await page.waitForSelector('#next-q');
        assert.ok(await page.locator('.opts button.right').count() === 1);
      }
    });
    await check('practice: 12 hands following the coach, chips add up', async () => {
      await page.goto(FILE + '#prefs');
      await page.selectOption('#p-speed', 'fast');
      await page.goto(FILE + '#practice');
      await page.click('#deal');
      let hands = 0;
      const t0 = Date.now();
      let rebuys = 0;
      while (hands < 12 && Date.now() - t0 < 120000) {
        const st = await page.evaluate(() => { const G = window.__academy.G; if (G.needRebuy) return 'rebuy'; if (!G.hand) return 'none'; if (G.hand.complete) return 'done'; return G.hand.toActSeat === 0 ? 'me' : 'bot'; });
        if (st === 'me') {
          await page.waitForSelector('#coach .sug', { timeout: 5000 });
          const sug = await page.textContent('#coach .sug');
          if (/انسحب/.test(sug)) await page.click('[data-a="fold"]');
          else if (/مرّر/.test(sug)) await page.click('[data-a="check"]');
          else if (/جارِ/.test(sug)) await page.click('[data-a="call"]');
          else if (/كل رقائقك/.test(sug)) { await page.click('[data-a="raise"]'); await page.click('[data-allin]'); }
          else { await page.click('[data-a="raise"]'); await page.fill('#rz-amt', sug.match(/\d+/)[0]); await page.click('#rz-go'); }
          assert.equal(await page.evaluate(() => { const e = document.getElementById('act-err'); return e ? e.textContent : ''; }), '');
        } else if (st === 'done') { hands++; await page.click('#next-hand'); }
        else if (st === 'rebuy') { rebuys++; await page.click('#rebuy'); }
        else await page.waitForTimeout(100);
      }
      assert.equal(hands, 12);
      const g = await page.evaluate(() => { const G = window.__academy.G; return { stacks: G.seats.map((s) => s.stack), st: G.stats }; });
      assert.equal(g.st.followed, g.st.decisions, 'every decision followed the coach');
      // my chips: start 2000 + rebuys + net
      assert.equal(g.stacks[0], 2000 + 2000 * rebuys + g.st.net);
    });
    await check('no bot cards are visible during a hand', async () => {
      await page.click('#next-hand').catch(() => {});
      await page.waitForTimeout(200);
      const vis = await page.evaluate(() => {
        const G = window.__academy.G;
        if (!G.hand || G.hand.complete) return 0;
        const faces = [...document.querySelectorAll('.seat:not(.you) .c:not(.back)')];
        return faces.length;
      });
      assert.equal(vis, 0);
    });
    await check('four-colour deck toggles', async () => {
      await page.goto(FILE + '#prefs');
      const col = () => page.evaluate(() => getComputedStyle(document.querySelector('#p-sample .c.s-d')).color);
      // expected colours = the stylesheet's own --blue and --red, resolved by the browser
      const ref = (v) => page.evaluate((name) => { const e = document.createElement('i'); e.style.color = `var(${name})`; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; }, v);
      const blue = await ref('--blue'), red = await ref('--red');
      assert.notEqual(blue, red);
      if (!(await page.isChecked('#p-four'))) await page.check('#p-four');
      assert.equal(await col(), blue, 'diamonds blue with four colours');
      await page.uncheck('#p-four');
      assert.equal(await col(), red, 'diamonds red with two colours');
    });
    await check('no sideways scrolling at 412 px, and in landscape', async () => {
      for (const h of ['#lessons', '#quiz', '#practice']) {
        await page.goto(FILE + h);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, h);
      }
      await page.setViewportSize({ width: 915, height: 412 });
      await page.goto(FILE + '#practice');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
    });
    await check('no script errors', () => assert.deepEqual(errs, []));
  } finally {
    await browser.close();
  }
  for (const [s, n] of results) console.log(s + '  ' + n);
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
