import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const invalid = {
  name: 'Broken Pad', category: 'Pads', comment: 'A candidate with invalid edits.', previewPattern: 'chords',
  parameters: [
    { name: 'volume', value: -8 },
    { name: 'a_osc1_type', value: 0 },
    { name: 'a_env1_attack', value: -1 },
    { name: 'a_filter1_resonance', value: 8 },
    { name: 'a_osc1_waveform', value: 99 },
  ],
};
const valid = (name) => ({
  name, category: 'Pads', comment: 'A validated repair with a slow bloom and controlled levels.', previewPattern: 'chords',
  parameters: [
    { name: 'volume', value: -8 },
    { name: 'a_osc1_type', value: 0 },
    { name: 'a_filter1_type', value: 1 },
    { name: 'a_filter1_cutoff', value: 35 },
    { name: 'a_env1_attack', value: -1 },
    { name: 'a_env1_decay', value: 0 },
    { name: 'a_env1_sustain', value: 0.8 },
    { name: 'a_env1_release', value: 1 },
  ],
});
const responses = [invalid, valid('Repaired Pad'), invalid, valid('Conservative Pad'), invalid, valid('Simple Safe Pad')];
const requests = [];
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('https://openrouter.ai/api/v1/chat/completions', async route => {
  const request = route.request();
  requests.push(request.postDataJSON());
  const responseIndex = requests.length - 1;
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ model: 'test/repair-model', choices: [{ message: { content: JSON.stringify(responses[responseIndex]) }, finish_reason: 'stop' }] }),
  });
});
await page.goto(`${baseUrl}/`);
await page.fill('#sound-description', 'A soft cinematic pad with a slow bloom and gentle stereo movement.');
await page.click('#generate-button');
await page.fill('#api-key-input', 'sk-or-v1-repair-browser-test-only');
await page.click('#settings-form button[type="submit"]');
await page.waitForFunction(() => !document.querySelector('#generation-error').hidden && !document.querySelector('#repair-actions').hidden);
assert.equal(await page.locator('#preset-name').textContent(), 'Preset name');
assert.match(await page.locator('#generation-error').textContent(), /a_osc1_waveform/);
assert.match(await page.locator('#generation-error').textContent(), /a_filter1_resonance/);

await page.click('#view-repair-prompt');
assert.match(await page.locator('#user-prompt-preview').textContent(), /Unknown Surge parameter/);
assert.match(await page.locator('#user-prompt-preview').textContent(), /a_osc1_waveform/);
assert.match(await page.locator('#user-prompt-preview').textContent(), /a_filter1_resonance/);
await page.click('#prompt-dialog .modal-close');
await page.click('[data-repair-mode="repair"]');
await page.waitForFunction(() => document.querySelector('#preset-name').textContent === 'Repaired Pad');
assert.equal(await page.locator('#generation-error').isHidden(), true);

await page.click('#generate-button');
await page.waitForFunction(() => !document.querySelector('#generation-error').hidden);
assert.equal(await page.locator('#preset-name').textContent(), 'Repaired Pad', 'A failed regeneration must preserve the last valid preset');
await page.click('[data-repair-mode="remove"]');
await page.waitForFunction(() => document.querySelector('#preset-name').textContent === 'Conservative Pad');

await page.click('#generate-button');
await page.waitForFunction(() => !document.querySelector('#generation-error').hidden);
await page.click('[data-repair-mode="simplify"]');
await page.waitForFunction(() => document.querySelector('#preset-name').textContent === 'Simple Safe Pad');

assert.equal(requests.length, 6);
assert.match(requests[1].messages[1].content, /<repair_strategy>/);
assert.match(requests[1].messages[1].content, /Unknown Surge parameter/);
assert.equal(requests[1].temperature, 0.18);
assert.match(requests[3].messages[1].content, /conservative removal strategy/);
assert.match(requests[5].messages[1].content, /simpler valid patch/);
assert.deepEqual(errors, []);
console.log(JSON.stringify({ repaired: 'Repaired Pad', removed: 'Conservative Pad', simplified: 'Simple Safe Pad', requests: requests.length, errors }, null, 2));
await browser.close();
