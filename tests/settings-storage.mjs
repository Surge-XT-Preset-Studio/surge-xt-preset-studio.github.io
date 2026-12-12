import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const storageKey = 'surge-preset-studio.preferences.v1';
const patch = {
  name: 'Stored Key Pad', category: 'Pads', comment: 'A valid patch generated with a persisted key.', previewPattern: 'chords',
  parameters: [
    { name: 'volume', value: -8 }, { name: 'a_osc1_type', value: 0 },
    { name: 'a_filter1_type', value: 1 }, { name: 'a_filter1_cutoff', value: 35 },
    { name: 'a_env1_attack', value: -1 }, { name: 'a_env1_decay', value: 0 },
    { name: 'a_env1_sustain', value: 0.8 }, { name: 'a_env1_release', value: 1 },
  ],
};
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
let requests = 0;
page.on('pageerror', error => errors.push(error.message));
await page.route('https://openrouter.ai/api/v1/chat/completions', async route => {
  requests += 1;
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: 'test/storage', choices: [{ message: { content: JSON.stringify(patch) } }] }) });
});
const savedPreferences = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), storageKey);

await page.goto(`${baseUrl}/`);
await page.click('#settings-button');
await page.fill('#api-key-input', 'sk-or-v1-persistent-browser-test');
await page.fill('#model-input', 'test/persistent-model');
assert.equal(await page.locator('#remember-key-input').isChecked(), true);
await page.click('#settings-form button[type="submit"]');
assert.equal((await savedPreferences()).apiKey, 'sk-or-v1-persistent-browser-test');
assert.equal((await savedPreferences()).model, 'test/persistent-model');

await page.reload();
assert.equal(await page.locator('#current-model').textContent(), 'test/persistent-model');
await page.click('#settings-button');
assert.equal(await page.locator('#api-key-input').inputValue(), 'sk-or-v1-persistent-browser-test');
assert.equal(await page.locator('#model-input').inputValue(), 'test/persistent-model');
await page.click('#settings-dialog .modal-close');
await page.fill('#sound-description', 'A soft cinematic pad with a slow bloom and gentle stereo movement.');
await page.click('#generate-button');
await page.waitForFunction(() => document.querySelector('#preset-name').textContent === 'Stored Key Pad');
assert.equal(requests, 1, 'The persisted key should generate without reopening Settings');
assert.equal(await page.locator('#settings-dialog').evaluate(dialog => dialog.open), false);

await page.click('#settings-button');
await page.locator('#remember-key-input').uncheck();
await page.click('#settings-form button[type="submit"]');
assert.equal((await savedPreferences()).rememberKey, false);
assert.equal('apiKey' in (await savedPreferences()), false, 'Opting out must remove the stored key');
await page.reload();
await page.click('#settings-button');
assert.equal(await page.locator('#api-key-input').inputValue(), '');

await page.fill('#api-key-input', 'sk-or-v1-clear-key-test');
await page.locator('#remember-key-input').check();
await page.click('#settings-form button[type="submit"]');
assert.equal((await savedPreferences()).apiKey, 'sk-or-v1-clear-key-test');
await page.click('#settings-button');
await page.click('#clear-key-button');
assert.equal(await page.locator('#api-key-input').inputValue(), '');
assert.equal((await savedPreferences()).apiKey, '');
assert.equal((await savedPreferences()).model, 'test/persistent-model', 'Clearing the key must not reset the model');
await page.click('#settings-dialog .modal-close');
await page.reload();
await page.click('#settings-button');
assert.equal(await page.locator('#api-key-input').inputValue(), '');
assert.deepEqual(errors, []);

console.log(JSON.stringify({ reloadGeneration: true, optOutRemovedKey: true, clearKey: true, requests, errors }, null, 2));
await browser.close();
