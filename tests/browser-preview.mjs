import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const page = await browser.newPage();
const logs = [];
page.on('console', msg => logs.push(`${msg.type()}: ${msg.text()}`));
page.on('pageerror', error => logs.push(`pageerror: ${error.stack || error.message}`));
page.setDefaultTimeout(60000);
await page.goto(`${baseUrl}/tests/preview-smoke.html`);
await page.click('#load');
await page.waitForFunction(() => previewSmoke.engine.patchLoaded || previewSmoke.lastError, undefined, { timeout: 60000 });
const load = await page.evaluate(() => ({ patchLoaded: previewSmoke.engine.patchLoaded, error: previewSmoke.lastError, status: document.querySelector('#status').textContent }));
assert.equal(load.patchLoaded, true, load.error || 'Native patch did not load');

// Guard against fully wet / long-pre-delay defaults: dry sound must start
// immediately even with the built-in Reverb 2 slot enabled.
await page.click('#play');
await page.waitForTimeout(150);
const earlyOutput = await page.evaluate(() => ({ peak: previewSmoke.maxPeak, rms: previewSmoke.maxRms, state: previewSmoke.engine.state }));
assert.ok(earlyOutput.peak > 0.001, `No immediate dry output with Reverb 2 defaults: ${JSON.stringify(earlyOutput)}`);

const patterns = {};
for (const id of ['chords', 'arpeggio', 'bass', 'lead', 'keys', 'pluck']) {
  await page.selectOption('#pattern', id);
  await page.evaluate(() => { previewSmoke.maxPeak = 0; previewSmoke.maxRms = 0; previewSmoke.framesMeasured = 0; });
  await page.click('#play');
  await page.waitForTimeout(1400);
  patterns[id] = await page.evaluate(() => ({
    state: previewSmoke.engine.state,
    peak: previewSmoke.maxPeak,
    rms: previewSmoke.maxRms,
    framesMeasured: previewSmoke.framesMeasured,
    error: previewSmoke.lastError,
  }));
  assert.equal(patterns[id].state, 'playing', `${id} did not enter playing state`);
  assert.ok(patterns[id].peak > 0.001, `${id} was silent: ${JSON.stringify(patterns[id])}`);
  assert.ok(patterns[id].rms > 0.0001, `${id} RMS too low: ${JSON.stringify(patterns[id])}`);
}

await page.click('#hot-swap');
await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Hot-swap accepted'));
const hotSwap = await page.evaluate(() => ({ state: previewSmoke.engine.state, patchLoaded: previewSmoke.engine.patchLoaded, error: previewSmoke.lastError }));
assert.equal(hotSwap.patchLoaded, true);
assert.equal(hotSwap.state, 'playing');
await page.click('#stop');
await page.waitForFunction(() => previewSmoke.engine.state === 'ready');
const stopped = await page.evaluate(() => ({ state: previewSmoke.engine.state, context: previewSmoke.engine._context.state }));
assert.equal(logs.filter(line => line.startsWith('pageerror')).length, 0, logs.join('\n'));

console.log(JSON.stringify({ load, earlyOutput, patterns, hotSwap, stopped, logs }, null, 2));
await browser.close();
