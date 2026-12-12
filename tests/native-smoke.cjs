const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const glueDir = fs.mkdtempSync(path.join(os.tmpdir(), "surge-native-smoke-"));
const gluePath = path.join(glueDir, "surge-node.cjs");
process.on("exit", () => fs.rmSync(glueDir, { recursive: true, force: true }));
fs.copyFileSync(new URL("../wasm/surge.js", `file://${__filename}`), gluePath);
const createSurgeModule = require(gluePath);

async function main() {
  const { BASE_PATCH_XML } = await import("../js/base-patch.js");
  const { packSurgeFxp } = await import("../js/fxp.js");
  const xml = BASE_PATCH_XML.replace('name="Init Saw"', 'name="Native Node Smoke"');
  const preset = { name: "Native Node Smoke", xml };
  const fxp = packSurgeFxp(preset.name, preset.xml);
  const data = fs.readFileSync(new URL("../wasm/surge.data", `file://${__filename}`));
  const dataBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const module = await createSurgeModule({
    wasmBinary: fs.readFileSync(new URL("../wasm/surge.wasm", `file://${__filename}`)),
    getPreloadedPackage: () => dataBuffer,
    print: (text) => console.log(`[surge] ${text}`),
    printErr: (text) => console.error(`[surge] ${text}`),
  });

  assert.equal(module._init_synth(48000), 1, "Surge initialization");
  const patchPointer = module._malloc(fxp.length);
  assert.ok(patchPointer, "Patch allocation");
  module.HEAPU8.set(fxp, patchPointer);
  assert.equal(module._load_fxp(patchPointer, fxp.length), 1, "FXP accepted by native Surge");
  module._free(patchPointer);

  const frames = 128;
  const left = module._malloc(frames * 4);
  const right = module._malloc(frames * 4);
  module._send_midi(0x90, 60, 100);
  let peak = 0;
  let sumSquares = 0;
  let samples = 0;
  for (let block = 0; block < 375; block += 1) {
    module._process_block(left, right, frames);
    for (const base of [left, right]) {
      const channel = module.HEAPF32.subarray(base >> 2, (base >> 2) + frames);
      for (const value of channel) {
        peak = Math.max(peak, Math.abs(value));
        sumSquares += value * value;
        samples += 1;
      }
    }
  }
  module._send_midi(0x80, 60, 0);
  module._all_notes_off();
  module._free(left);
  module._free(right);
  module._destroy_synth();

  const rms = Math.sqrt(sumSquares / samples);
  console.log(JSON.stringify({ patch: preset.name, fxpBytes: fxp.length, sampleRate: 48000, samplesPerChannel: samples / 2, peak, rms }, null, 2));
  assert.ok(peak > 0.001, `Expected non-silent PCM, got peak ${peak}`);
  assert.ok(rms > 0.0001, `Expected audible RMS, got ${rms}`);
  assert.ok(Number.isFinite(peak) && Number.isFinite(rms), "PCM must be finite");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
