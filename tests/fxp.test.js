import test from "node:test";
import assert from "node:assert/strict";
import { packSurgeFxp, parseSurgeFxp, formatBytes, FXP_FORMAT } from "../js/fxp.js";

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><patch revision="22"><meta name="Test"/><parameters></parameters></patch>';
const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));

test("packSurgeFxp matches Surge XT outer and sub3 headers", () => {
  const bytes = packSurgeFxp("Test Patch", xml);
  const view = new DataView(bytes.buffer);
  const xmlLength = new TextEncoder().encode(xml).length;
  assert.equal(FXP_FORMAT.xmlOffset, 92);
  assert.equal(ascii(bytes, 0, 4), "CcnK");
  assert.equal(view.getUint32(4, false), 0);
  assert.equal(ascii(bytes, 8, 4), "FPCh");
  assert.equal(view.getUint32(12, false), 1);
  assert.equal(ascii(bytes, 16, 4), "cjs3");
  assert.equal(view.getUint32(20, false), 1);
  assert.equal(view.getUint32(24, false), 1);
  assert.equal(view.getUint32(56, false), 32 + xmlLength);
  assert.equal(ascii(bytes, 60, 4), "sub3");
  assert.equal(view.getUint32(64, true), xmlLength);
  for (let index = 0; index < 6; index += 1) assert.equal(view.getUint32(68 + index * 4, true), 0);
  assert.equal(bytes.length, 92 + xmlLength);
});

test("FXP round trip preserves UTF-8 XML and program name", () => {
  const unicodeXml = xml.replace('name="Test"', 'name="Café &amp; Glass"');
  const result = parseSurgeFxp(packSurgeFxp("Café Glass", unicodeXml));
  assert.equal(result.name, "Café Glass");
  assert.equal(result.xml, unicodeXml);
  assert.deepEqual(result.wavetableSizes, [0, 0, 0, 0, 0, 0]);
});

test("program names truncate on UTF-8 codepoint boundaries at 28 bytes", () => {
  const name = "🎹".repeat(20);
  const result = parseSurgeFxp(packSurgeFxp(name, xml));
  assert.equal(result.name, "🎹".repeat(7));
  assert.equal(new TextEncoder().encode(result.name).length, 28);
});

test("parser accepts a Uint8Array view with a nonzero byte offset", () => {
  const packed = packSurgeFxp("Offset", xml);
  const wrapped = new Uint8Array(packed.length + 13);
  wrapped.set(packed, 13);
  assert.equal(parseSurgeFxp(wrapped.subarray(13)).xml, xml);
});

test("parser rejects inconsistent inner and outer lengths", () => {
  const outer = packSurgeFxp("Bad", xml);
  new DataView(outer.buffer).setUint32(56, 33, false);
  assert.throws(() => parseSurgeFxp(outer), /chunk length/);

  const inner = packSurgeFxp("Bad", xml);
  new DataView(inner.buffer).setUint32(64, 999999, true);
  assert.throws(() => parseSurgeFxp(inner), /lengths/);
});

test("parser rejects wrong plugin and missing sub3", () => {
  const wrongPlugin = packSurgeFxp("Bad", xml);
  wrongPlugin[16] = 0;
  assert.throws(() => parseSurgeFxp(wrongPlugin), /Surge XT/);
  const wrongChunk = packSurgeFxp("Bad", xml);
  wrongChunk[60] = 0;
  assert.throws(() => parseSurgeFxp(wrongChunk), /sub3/);
});

test("formatBytes produces useful compact labels", () => {
  assert.equal(formatBytes(900), "900 B");
  assert.equal(formatBytes(4096), "4.0 KB");
});
