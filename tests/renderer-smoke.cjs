// Uses an existing Playwright installation and browser; does not install anything.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core BROWSER_PATH=/path/to/browser
// BASE_URL=http://127.0.0.1:8000 node tests/renderer-smoke.cjs
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
const base = process.env.BASE_URL || 'http://127.0.0.1:8000';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error' || /Shader Error|VALIDATE_STATUS false|INVALID_OPERATION/i.test(m.text())) errors.push(m.text());
    });
    await page.addInitScript(() => {
      window.drawCalls = 0;
      for (const method of ['drawArrays', 'drawElements']) {
        const original = WebGL2RenderingContext.prototype[method];
        WebGL2RenderingContext.prototype[method] = function (...args) { window.drawCalls++; return original.apply(this, args); };
      }
    });
    await page.goto(`${base}/v1.html`);
    await page.waitForFunction(() => drawCalls > 3 || !document.querySelector('#sceneError').hidden);
    assert.deepEqual(errors, []);
    assert.equal(await page.isVisible('#sceneError'), false, 'WebGL lab initialized');
    await page.click('#pauseButton');
    const held = await page.evaluate(() => drawCalls);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => drawCalls), held, 'paused lab submits no GPU work');
    await page.click('#pauseButton');
    // Simulated visibility transition exercises scheduling; not a physical OS tab test.
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    const hidden = await page.evaluate(() => drawCalls);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => drawCalls), hidden, 'hidden lab submits no GPU work');
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(n => drawCalls > n, hidden);
    await page.click('#pauseButton');
    for (const [quality, draws] of [['lite', 1], ['ultra', 2], ['balanced', 2], ['auto', 2]]) {
      const before = await page.evaluate(() => drawCalls);
      await page.selectOption('#quality', quality);
      assert.equal(await page.getAttribute('#pauseButton', 'aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => drawCalls) - before, draws, quality + ' redraw while paused');
      assert.match(await page.textContent('#fpsReadout'), new RegExp(quality === 'auto' ? 'Auto.*Balanced' : quality, 'i'));
    }
    for (const [id, max] of [['azimuth', 360], ['inclination', 180], ['approach', 100]]) {
      assert.deepEqual(await page.locator('#' + id).evaluate(el => [+el.min, +el.max]), [0, max], id);
    }
    for (const mode of ['lens', 'cinematic', 'grid']) {
      const before = await page.evaluate(() => drawCalls);
      await page.selectOption('#mode', mode);
      await page.waitForFunction(n => drawCalls > n, before);
      assert.equal(await page.inputValue('#mode'), mode);
    }
    const canvas = page.locator('#scene canvas');
    await canvas.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await canvas.boundingBox();
    await page.mouse.move(x + width * 0.5, y + height * 0.5);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.65, y + height * 0.6, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await page.inputValue('#azimuth'), '0', 'horizontal orbit');
    assert.notEqual(await page.inputValue('#inclination'), '81', 'vertical orbit');
    await page.click('#resetButton');
    for (const [id, value] of Object.entries({ azimuth: '0', inclination: '81', mode: 'cinematic', approach: '0' })) {
      assert.equal(await page.inputValue('#' + id), value, 'reset ' + id);
    }
    await page.click('#pauseButton');
    const result = await page.evaluate(async () => {
      const { createBlackHoleRenderer } = await import('./black-hole-renderer.js');
      const view = createBlackHoleRenderer();
      const budgets = ['high', 'low'].map(quality => {
        view.resize(8000, 8000, { quality, pixelRatio: 4 });
        const { width, height, quality: profile } = view.info;
        return [profile, width, height];
      });
      for (const scale of [1, 0.75]) {
        view.resize(320, 200, { quality: 'lite', pixelRatio: 4, renderScale: scale });
        if (view.info.width !== 288 * scale || view.info.height !== 180 * scale) throw Error('Lite DPR cap at ' + scale);
      }
      view.resize(320, 200);
      if (view.info.quality !== 'balanced') throw Error('Expected Balanced after default resize');
      for (const approach of [0, 0.25, 0.5, 0.75, 1]) {
        view.render({ time: 100000, approach, brightness: 0.8, inclination: 86 });
      }
      view.render({ time: NaN, approach: Infinity, brightness: -5, inclination: 999, azimuth: NaN, mode: 'invalid' });
      const probe = document.createElement('canvas');
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      async function sample(mode, azimuth = 0, inclination = 76) {
        const image = new Image();
        const { quality } = view.info;
        const before = drawCalls;
        view.render({ time: 12, mode, azimuth, inclination });
        image.src = view.canvas.toDataURL(); // Read before WebGL discards the drawing buffer.
        if (drawCalls - before !== (quality === 'lite' ? 1 : 2)) throw Error(`${quality} / ${mode} draw count`);
        await image.decode();
        probe.width = image.width; probe.height = image.height;
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, probe.width, probe.height);
        const rgb = data.filter((_, i) => i % 4 !== 3);
        if (rgb.filter(v => v > 24).length < 100) throw Error(`${quality} / ${mode} appears black at ${azimuth}, ${inclination}`);
        return rgb;
      }
      const modes = ['cinematic', 'lens', 'grid'];
      const frames = [];
      for (const mode of modes) {
        const rgb = await sample(mode);
        const turned = await sample(mode, 0.73);
        for (const other of [...frames, turned]) {
          if (rgb.filter((v, i) => Math.abs(v - other[i]) > 8).length < 100) throw Error(mode + ' lacks visible variation');
        }
        frames.push(rgb);
      }
      await sample('cinematic', -Math.PI * 3, 0);
      await sample('cinematic', Math.PI * 5, 180);
      for (const quality of ['lite', 'ultra']) {
        view.resize(320, 200, { quality, renderScale: quality === 'lite' ? 0.75 : 1 });
        if (view.info.quality !== quality) throw Error('Profile switch failed: ' + quality);
        for (const mode of modes) await sample(mode);
      }
      const calls = view.info.frames;
      view.dispose(); view.dispose();
      return { budgets, calls, disposed: view.info.disposed, rendersAfterDispose: view.render() };
    });
    assert.deepEqual(result.budgets.map(([profile]) => profile), ['ultra', 'lite'], 'legacy aliases');
    for (const [quality, width, height] of result.budgets) {
      const pixels = quality === 'lite' ? 600000 : 3000000;
      assert.ok(Math.abs(width * height - pixels) <= width + height, quality + ' rounded pixel budget');
    }
    assert.deepEqual(errors, []);
    assert.equal(result.calls, 20);
    assert.ok(result.disposed);
    assert.equal(result.rendersAfterDispose, false);
    console.log('PASS lab orbit, modes, reset, pause/visibility and renderer profiles, draws, pixels, input, budget, disposal');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
