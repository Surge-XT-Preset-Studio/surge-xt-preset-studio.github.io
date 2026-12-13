import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const storageKey = 'surge-preset-studio.preferences.v1';
const defaultModel = 'anthropic/claude-sonnet-4.5';
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const savedPreferences = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), storageKey);

await page.goto(`${baseUrl}/`);
assert.equal(await page.locator('#current-model').textContent(), defaultModel);
assert.equal((await page.locator('#brief-library-button').textContent()).trim(), 'Library');
assert.equal((await page.locator('#example-button').textContent()).trim(), 'Examples');
assert.equal(await page.locator('.generate-row #save-brief-button.icon-button').count(), 1);
assert.equal(await page.locator('#api-key-banner').isVisible(), true);
assert.match(await page.locator('#api-key-banner').textContent(), /Create a free OpenRouter account/);
assert.match(await page.locator('#api-key-banner').textContent(), /openrouter\/free/);
assert.match(await page.locator('#api-key-banner').textContent(), /less capable and more prone to invalid parameters/);
assert.equal(await page.locator('#model-options option[value="openrouter/free"]').count(), 1);
await page.click('#banner-settings-button');
assert.equal(await page.locator('#settings-dialog').evaluate(dialog => dialog.open), true);
await page.click('#settings-dialog .modal-close');
assert.doesNotMatch(await page.locator('.site-footer').textContent(), /Preview setup/);
assert.match(await page.locator('.site-footer').textContent(), /Get Surge XT/);
assert.equal(await page.locator('.site-footer a[href="./PREVIEW_SETUP.md"]').count(), 0);
assert.equal(await page.locator('#source-code-link').getAttribute('href'), 'https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io');
assert.equal(await page.locator('#report-issue-link').getAttribute('href'), 'https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io/-/work_items/new?type=Issue&initialCreationContext=list-route');
assert.equal(await page.locator('input[name="category"][value="Guitars"]').count(), 0);
await page.click('#about-button');
assert.equal(await page.locator('#about-dialog').evaluate(dialog => dialog.open), true);
assert.match(await page.locator('#about-dialog').textContent(), /Surge XT Preset Studio/);
assert.match(await page.locator('#about-dialog').textContent(), /Nicholas GIrga/);
assert.match(await page.locator('#about-dialog').textContent(), /Version (dev|[a-f0-9]{12})/);
assert.equal(await page.locator('#about-source-link').getAttribute('href'), 'https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io');
assert.equal(await page.locator('#about-dialog a[href="https://nickgirga.com"]').count(), 1);
assert.equal(await page.locator('#about-dialog a[href="https://nickgirga.com/music"]').count(), 1);
assert.equal(await page.locator('#about-dialog a[href="https://ko-fi.com/nickgirga"]').count(), 1);
await page.click('#about-dialog .modal-close');

await page.click('#settings-button');
assert.equal(await page.locator('#settings-dialog .privacy-note').count(), 0);
assert.doesNotMatch(await page.locator('#settings-dialog').textContent(), /The preview engine is a separate, large download/);
await page.fill('#api-key-input', 'sk-or-v1-defaults-test');
await page.fill('#model-input', 'test/custom-model');
await page.locator('#auto-preview-input').check();
await page.click('#settings-form button[type="submit"]');
assert.equal((await savedPreferences()).model, 'test/custom-model');
assert.equal((await savedPreferences()).autoPreview, true);
assert.equal(await page.locator('#api-key-banner').isVisible(), false);

await page.click('#settings-button');
await page.click('#default-model-button');
assert.equal(await page.locator('#model-input').inputValue(), defaultModel);
await page.click('#settings-form button[type="submit"]');
assert.equal((await savedPreferences()).model, defaultModel);
assert.equal(await page.locator('#current-model').textContent(), defaultModel);
await page.evaluate(() => {
  localStorage.setItem('surge-preset-studio.saved-briefs.v1', JSON.stringify([{ id: 'reset-brief' }]));
  localStorage.setItem('surge-preset-studio.saved-presets.v1', JSON.stringify([{ id: 'reset-preset' }]));
});

await page.click('#settings-button');
page.once('dialog', async dialog => {
  assert.equal(dialog.type(), 'confirm');
  await dialog.accept();
});
await page.click('#clear-settings-button');
await page.waitForFunction(() => !document.querySelector('#settings-dialog').open);
assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null);
assert.equal(await page.evaluate(() => localStorage.getItem('surge-preset-studio.saved-briefs.v1')), null);
assert.equal(await page.evaluate(() => localStorage.getItem('surge-preset-studio.saved-presets.v1')), null);
await page.click('#settings-button');
assert.equal(await page.locator('#api-key-input').inputValue(), '');
assert.equal(await page.locator('#model-input').inputValue(), defaultModel);
assert.equal(await page.locator('#auto-preview-input').isChecked(), false);
assert.equal(await page.locator('#remember-key-input').isChecked(), true);
await page.click('#settings-dialog .modal-close');

await page.reload();
assert.equal(await page.locator('#current-model').textContent(), defaultModel);
assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null);
assert.deepEqual(errors, []);
console.log(JSON.stringify({ defaultModel, footerLinkRemoved: true, returnToDefault: true, clearAllSettings: true, errors }, null, 2));
await browser.close();
