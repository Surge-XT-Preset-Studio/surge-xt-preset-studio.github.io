import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const patch = {
  name: 'Browser Test Pad', category: 'Pads',
  comment: 'A wide, slowly blooming test pad with gentle motion and polished ambience.',
  previewPattern: 'chords',
  parameters: [
    {name:'volume',value:-8},{name:'polylimit',value:12},{name:'a_polymode',value:0},{name:'a_osc1_type',value:0},{name:'a_osc1_param0',value:-0.25},{name:'a_osc1_param6',value:4},{name:'a_osc1_param5',value:0.2},
    {name:'a_osc2_type',value:0},{name:'a_osc2_pitch',value:0.08},{name:'a_mute_o2',value:0},{name:'a_level_o2',value:0.6},{name:'a_filter1_type',value:2},
    {name:'a_filter1_cutoff',value:28,modulations:[{source:'lfo1',depth:5}]},{name:'a_filter1_resonance',value:0.25},{name:'a_filter1_envmod',value:18},
    {name:'a_env2_attack',value:-5},{name:'a_env2_decay',value:-1},{name:'a_env2_sustain',value:0.3},{name:'a_env2_release',value:1},
    {name:'a_env1_attack',value:-1},{name:'a_env1_decay',value:0},{name:'a_env1_sustain',value:0.85},{name:'a_env1_release',value:1.5},
    {name:'a_lfo0_shape',value:0},{name:'a_lfo0_rate',value:-1},{name:'a_lfo0_magnitude',value:0.4},{name:'fx13_type',value:11},{name:'fx13_p10',value:0.35}
  ],
};
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage();
const logs = [];
page.on('console', msg => logs.push(`${msg.type()}: ${msg.text()}`));
page.on('pageerror', error => logs.push(`pageerror: ${error.stack || error.message}`));
await page.addInitScript(() => {
  const NativeNode = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends NativeNode {
    constructor(...args) { super(...args); window.__surgeNode = this; }
  };
});
await page.route('https://openrouter.ai/api/v1/chat/completions', route => route.fulfill({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ model: 'test/browser-model', choices: [{ message: { content: JSON.stringify(patch) }, finish_reason: 'stop' }] }),
}));
await page.goto(`${baseUrl}/`);
await page.fill('#sound-description', 'A wide cinematic pad with a slow bloom, gentle stereo drift, and polished long ambience.');
await page.click('#generate-button');
await page.fill('#api-key-input', 'sk-or-v1-browser-integration-test-only');
await page.click('#settings-form button[type="submit"]');
await page.waitForFunction(() => !document.querySelector('#generated-state').hidden && document.querySelector('#preset-name').textContent === 'Browser Test Pad');
assert.equal(await page.locator('#generation-error').isHidden(), true);
await page.click('#play-button');
await page.waitForFunction(() => window.__surgeNode || document.querySelector('#engine-status').textContent.includes('unavailable'));
await page.evaluate(() => {
  const node = window.__surgeNode;
  const analyser = node.context.createAnalyser();
  analyser.fftSize = 2048;
  node.connect(analyser);
  window.__appAnalyser = analyser;
});
await page.waitForFunction(() => document.querySelector('#engine-status').textContent.includes('Surge DSP live'), undefined, { timeout: 60000 });
await page.waitForTimeout(1400);
const result = await page.evaluate(() => {
  const analyser = window.__appAnalyser;
  const data = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(data);
  let peak = 0, sum = 0;
  for (const value of data) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
  return {
    name: document.querySelector('#preset-name').textContent,
    engine: document.querySelector('#engine-status').textContent.trim(),
    time: document.querySelector('#preview-current-time').textContent,
    peak,
    rms: Math.sqrt(sum / data.length),
    downloadEnabled: !document.querySelector('#download-button').disabled,
  };
});
assert.ok(result.peak > 0.001, `App preview was silent: ${JSON.stringify(result)}`);
assert.ok(result.rms > 0.0001);
await page.click('#play-button');
await page.waitForFunction(() => document.querySelector('#play-label').textContent === 'Play preview');
assert.equal(logs.filter(line => line.startsWith('pageerror')).length, 0, logs.join('\n'));
console.log(JSON.stringify({ result, logs }, null, 2));
await browser.close();
