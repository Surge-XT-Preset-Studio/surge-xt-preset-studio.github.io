import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.PREVIEW_TEST_URL || 'http://localhost:4173';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(`${baseUrl}/`);
await page.evaluate(() => {
  document.querySelector('#empty-state').hidden = true;
  document.querySelector('#generated-state').hidden = false;
});

async function measure() {
  return page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    return {
      generate: rect('#generate-button'),
      saveBrief: rect('#save-brief-button'),
      download: rect('#download-button'),
      savePreset: rect('#save-preset-button'),
    };
  });
}
function assertSameRow(a, b, label) {
  assert.ok(Math.abs(a.y - b.y) < 1.5, `${label} should share a top edge`);
  assert.ok(Math.abs(a.height - b.height) < 1.5, `${label} should have matching heights`);
  assert.ok(a.x < b.x, `${label} should keep the bookmark to the right of the main action`);
}

const desktop = await measure();
assertSameRow(desktop.generate, desktop.saveBrief, 'Desktop Generate/Save brief');
assertSameRow(desktop.download, desktop.savePreset, 'Desktop Download/Save preset');

await page.setViewportSize({ width: 390, height: 600 });
const mobile = await measure();
assertSameRow(mobile.generate, mobile.saveBrief, 'Mobile Generate/Save brief');
assertSameRow(mobile.download, mobile.savePreset, 'Mobile Download/Save preset');

await page.click('#settings-button');
const modalScroll = await page.evaluate(() => {
  const dialog = document.querySelector('#settings-dialog');
  const body = dialog.querySelector('.modal-body');
  const footer = dialog.querySelector('.modal-footer');
  const rect = dialog.getBoundingClientRect();
  const footerRect = footer.getBoundingClientRect();
  body.scrollTop = body.scrollHeight;
  return {
    dialogOpen: dialog.open,
    overflowY: getComputedStyle(body).overflowY,
    clientHeight: body.clientHeight,
    scrollHeight: body.scrollHeight,
    scrollTop: body.scrollTop,
    dialogTop: rect.top,
    dialogBottom: rect.bottom,
    footerBottom: footerRect.bottom,
    viewportHeight: window.innerHeight,
  };
});
assert.equal(modalScroll.dialogOpen, true);
assert.equal(modalScroll.overflowY, 'auto');
assert.ok(modalScroll.scrollHeight > modalScroll.clientHeight, 'Settings body should overflow on mobile');
assert.ok(modalScroll.scrollTop > 0, 'Settings body should scroll on mobile');
assert.ok(modalScroll.dialogTop >= 0 && modalScroll.dialogBottom <= modalScroll.viewportHeight, 'Dialog should fit within mobile viewport');
assert.ok(modalScroll.footerBottom <= modalScroll.dialogBottom + 1, 'Footer should remain inside dialog');

console.log(JSON.stringify({ desktop: { generate: desktop.generate.height, saveBrief: desktop.saveBrief.height }, mobile: { generate: mobile.generate.height, saveBrief: mobile.saveBrief.height, sameRow: true }, modalScroll, errors: [] }, null, 2));
await browser.close();
