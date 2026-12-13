import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSurgeFxp } from '../js/fxp.js';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const briefsKey = 'surge-preset-studio.saved-briefs.v1';
const presetsKey = 'surge-preset-studio.saved-presets.v1';
const patch = (name, category, cutoff) => ({
  name, category, comment: `${name} with a restrained, playable character.`, previewPattern: category === 'Leads' ? 'lead' : 'chords',
  parameters: [
    { name: 'volume', value: -8 }, { name: 'a_osc1_type', value: 0 },
    { name: 'a_level_o1', value: 0.75 }, { name: 'a_mute_o1', value: 0 },
    { name: 'a_filter1_type', value: 1 }, { name: 'a_filter1_cutoff', value: cutoff },
    { name: 'a_env1_attack', value: -5 }, { name: 'a_env1_decay', value: -1 },
    { name: 'a_env1_sustain', value: 0.8 }, { name: 'a_env1_release', value: -1 },
  ],
});
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage();
const errors = [];
const responses = [patch('First Pad', 'Pads', 32), patch('Second Lead', 'Leads', 42)];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  const NativeNode = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends NativeNode {
    constructor(...args) { super(...args); window.__libraryNode = this; }
  };
});
let requestIndex = 0;
await page.route('https://openrouter.ai/api/v1/chat/completions', async route => {
  const current = responses[Math.min(requestIndex++, responses.length - 1)];
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: 'test/library', choices: [{ message: { content: JSON.stringify(current) } }] }) });
});
const generate = async (description) => {
  await page.fill('#sound-description', description);
  await page.click('#generate-button');
  await page.waitForFunction(() => !document.querySelector('#generated-state').hidden);
};
const savePreset = async (name, description = '') => {
  await page.click('#save-preset-button');
  await page.fill('#save-item-name', name);
  await page.fill('#save-item-description', description);
  await page.click('#save-item-form button[type="submit"]');
};
const openPresets = async () => {
  await page.click('#preset-library-button');
  await page.waitForFunction(() => document.querySelector('#library-dialog').open && !document.querySelector('#library-list-presets').hidden);
};
const row = (name) => page.locator('.library-item').filter({ hasText: name });

await page.goto(`${baseUrl}/`);
await page.click('#settings-button');
await page.fill('#api-key-input', 'sk-or-v1-library-test-only');
await page.click('#settings-form button[type="submit"]');
await generate('A soft cinematic pad with a warm body and restrained ambience.');
await savePreset('Alpha Saved', 'A warm favorite to revisit');
await generate('A rounded mono lead with quick attack and gentle vibrato.');
await savePreset('Beta Saved', 'Useful lead settings');
await openPresets();
assert.equal(await row('Alpha Saved').count(), 1);
assert.equal(await row('Beta Saved').count(), 1);
const exportEvent = page.waitForEvent('download');
await page.click('#export-library-button');
const libraryDownload = await exportEvent;
const libraryPath = await libraryDownload.path();
const exportedJson = JSON.parse(readFileSync(libraryPath, 'utf8'));
assert.equal(exportedJson.soundBriefs.length, 0);
assert.equal(exportedJson.presets.length, 2);
await page.evaluate(([briefs, presets]) => {
  localStorage.removeItem(briefs);
  localStorage.removeItem(presets);
}, [briefsKey, presetsKey]);
await page.setInputFiles('#library-import-input', libraryPath);
await page.waitForFunction(() => document.querySelectorAll('#library-list-presets .library-item').length === 2);
await page.click('#library-dialog .modal-close');

await page.reload();
await openPresets();
await page.setInputFiles('#library-import-input', libraryPath);
await page.waitForFunction(() => document.querySelectorAll('#library-list-presets .library-item').length === 2);
assert.equal(await row('Alpha Saved').count(), 1);
assert.equal(await row('Beta Saved').count(), 1);
assert.equal(await row('Alpha Saved').locator('.library-load-button').count(), 0, 'Items should load from the card, not a separate Load button');
await row('Alpha Saved').getByRole('button', { name: 'Load Alpha Saved', exact: true }).click();
assert.equal(await page.locator('#preset-name').textContent(), 'First Pad');
await page.click('#play-button');
await page.waitForFunction(() => document.querySelector('#engine-status').textContent.includes('Surge DSP live'));
await openPresets();
assert.equal(await row('Beta Saved').locator('.library-play-button').count(), 0, 'Preset cards should not have a Play button');
const downloadPromise = page.waitForEvent('download');
await row('Beta Saved').getByRole('button', { name: 'Download Beta Saved' }).click();
const downloaded = await downloadPromise;
assert.equal(downloaded.suggestedFilename(), 'Beta Saved.fxp');
const downloadedPath = await downloaded.path();
const parsedDownload = parseSurgeFxp(readFileSync(downloadedPath));
assert.equal(parsedDownload.name, 'Second Lead');
assert.ok(parsedDownload.xml.includes('<patch revision="22">'));
await row('Beta Saved').getByRole('button', { name: 'Load Beta Saved', exact: true }).click();
await page.click('#play-button');
try {
  await page.waitForFunction(() => document.querySelector('#preset-name').textContent === 'Second Lead' && document.querySelector('#engine-status').textContent.includes('Surge DSP live'));
} catch (error) {
  console.error('Beta playback state:', await page.evaluate(() => ({
    preset: document.querySelector('#preset-name').textContent,
    engine: document.querySelector('#engine-status').textContent,
    note: document.querySelector('#preview-note').textContent,
    playLabel: document.querySelector('#play-label').textContent,
    libraryOpen: document.querySelector('#library-dialog').open,
  })));
  throw error;
}
await page.waitForTimeout(250);
assert.equal(await page.locator('#play-label').textContent(), 'Stop preview');

await openPresets();
await row('Alpha Saved').getByRole('button', { name: 'Delete Alpha Saved' }).click();
assert.equal(await row('Alpha Saved').count(), 0);
assert.equal(await row('Beta Saved').count(), 1);
let stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), presetsKey);
assert.equal(stored.length, 1);
assert.equal(stored[0].name, 'Beta Saved');
await page.click('#library-dialog .modal-close');
await page.reload();
await openPresets();
assert.equal(await row('Alpha Saved').count(), 0);
assert.equal(await row('Beta Saved').count(), 1);
await row('Beta Saved').getByRole('button', { name: 'Delete Beta Saved' }).click();
assert.match(await page.locator('#library-list-presets').textContent(), /No saved presets yet/);
await page.click('#library-dialog .modal-close');

const brief = 'A soft electric piano with warm tines, gentle velocity brightness, and a small polished room.';
await page.fill('#sound-description', brief);
await page.locator('input[name="category"][value="Keys"] + span').click();
await page.selectOption('#character-select', 'experimental');
await page.click('#save-brief-button');
await page.fill('#save-item-name', 'Go To Keys');
await page.fill('#save-item-description', 'My favorite starting point');
await page.click('#save-item-form button[type="submit"]');
await page.click('#save-brief-button');
await page.fill('#save-item-name', 'Other Brief');
await page.click('#save-item-form button[type="submit"]');
await page.click('#brief-library-button');
assert.equal(await row('Go To Keys').count(), 1);
assert.equal(await row('Other Brief').count(), 1);
await page.click('#library-dialog .modal-close');
await page.reload();
await page.click('#brief-library-button');
await row('Go To Keys').getByRole('button', { name: 'Load Go To Keys', exact: true }).click();
assert.equal(await page.locator('#sound-description').inputValue(), brief);
assert.equal(await page.locator('input[name="category"][value="Keys"]').isChecked(), true);
assert.equal(await page.locator('#character-select').inputValue(), 'experimental');

await page.click('#brief-library-button');
await row('Go To Keys').getByRole('button', { name: 'Delete Go To Keys' }).click();
assert.equal(await row('Go To Keys').count(), 0);
assert.equal(await row('Other Brief').count(), 1);
stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), briefsKey);
assert.equal(stored.length, 1);
assert.equal(stored[0].name, 'Other Brief');
await row('Other Brief').getByRole('button', { name: 'Delete Other Brief' }).click();
assert.match(await page.locator('#library-list-briefs').textContent(), /No saved sound briefs yet/);
assert.deepEqual(errors, []);
console.log(JSON.stringify({ presetPersistence: true, presetSwapPlayback: true, briefPersistence: true, individualDeletion: true, errors }, null, 2));
await browser.close();
