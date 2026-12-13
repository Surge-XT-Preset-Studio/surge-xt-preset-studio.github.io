import test from "node:test";
import assert from "node:assert/strict";
import { extractJsonObject, normalizePreset, safePresetFilename, PresetValidationError, FX_DEFAULTS } from "../js/preset.js";

const valid = () => ({
  name: "Velvet Current",
  category: "Leads",
  comment: "A soft lead with slow movement.",
  previewPattern: "lead",
  parameters: [
    { name: "a_osc1_type", value: 0 },
    { name: "a_env1_attack", value: -6 },
    { name: "a_env1_release", value: -2 },
    { name: "a_filter1_cutoff", value: 30, modulations: [{ source: "lfo1", depth: 4 }] },
  ],
});

test("extractJsonObject accepts raw, fenced, and minimally annotated responses", () => {
  const expected = { name: "Test" };
  assert.deepEqual(extractJsonObject('{"name":"Test"}'), expected);
  assert.deepEqual(extractJsonObject('```json\n{"name":"Test"}\n```'), expected);
  assert.deepEqual(extractJsonObject('Here is the patch:\n{"name":"Test"}\nEnjoy.'), expected);
});

test("extractJsonObject rejects non-JSON and oversized responses", () => {
  assert.throws(() => extractJsonObject("not json"), PresetValidationError);
  assert.throws(() => extractJsonObject(`{"x":"${"a".repeat(1_000_100)}"}`), /too large/);
});

test("normalizePreset preserves valid operations and modulation sources", () => {
  const result = normalizePreset(valid());
  assert.equal(result.name, "Velvet Current");
  assert.equal(result.parameters[3].modulations[0].source, 17);
  assert.equal(result.parameters[3].modulations[0].sourceIndex, 0);
});

test("normalizePreset accepts a simple parameter map", () => {
  const input = valid();
  input.parameters = { a_osc1_type: 0, a_env1_attack: -8, a_env1_decay: -2, a_env1_release: -4 };
  assert.equal(normalizePreset(input).parameters.length, 4);
});

test("normalizePreset rejects duplicate edits, invalid values, and unknown categories", () => {
  const duplicate = valid();
  duplicate.parameters.push({ name: "a_osc1_type", value: 1 });
  assert.throws(() => normalizePreset(duplicate), /more than once/);

  const nan = valid();
  nan.parameters[0].value = "0";
  assert.throws(() => normalizePreset(nan), /finite JSON number/);

  const category = valid();
  category.category = "Something Else";
  assert.throws(() => normalizePreset(category), /category/);
  category.category = "Guitars";
  assert.throws(() => normalizePreset(category), /category/, "Guitars is intentionally unsupported");
});

test("normalizePreset rejects unknown modulation and excessive routing", () => {
  const input = valid();
  input.parameters[3].modulations = [{ source: "inventedLfo", depth: 2 }];
  assert.throws(() => normalizePreset(input), /Unknown modulation source/);
  input.parameters[3].modulations = Array.from({ length: 13 }, () => ({ source: "lfo1", depth: 1 }));
  assert.throws(() => normalizePreset(input), /at most 12/);
});

test("effect edits require a type and constrain effect type values", () => {
  const missingType = valid();
  missingType.parameters.push({ name: "fx1_p0", value: 0.5 });
  assert.throws(() => normalizePreset(missingType), /fx1_type/);

  const badType = valid();
  badType.parameters.push({ name: "fx1_type", value: 99 });
  assert.throws(() => normalizePreset(badType), /supported list/);
});

test("safePresetFilename creates portable names with an FXP extension", () => {
  assert.equal(safePresetFilename("  Café / Glass: Redux!?  "), "Cafe Glass Redux.fxp");
  assert.equal(safePresetFilename("///"), "Surge Preset.fxp");
});

test("built-in effect defaults preserve the dry signal and use short pre-delay", () => {
  assert.ok(FX_DEFAULTS[1][10] > 0 && FX_DEFAULTS[1][10] <= 0.45, "Delay mix p10");
  assert.ok(FX_DEFAULTS[2][9] > 0 && FX_DEFAULTS[2][9] <= 0.45, "Reverb 1 mix p9");
  assert.ok(FX_DEFAULTS[11][9] > 0 && FX_DEFAULTS[11][9] <= 0.45, "Reverb 2 mix p9");
  assert.ok(FX_DEFAULTS[9][6] > 0 && FX_DEFAULTS[9][6] <= 0.6, "Chorus mix p6");
  assert.ok(FX_DEFAULTS[12][10] > 0 && FX_DEFAULTS[12][10] <= 0.6, "Flanger mix p10");
  assert.ok(FX_DEFAULTS[1][2] <= 0.75, "Delay feedback");
  assert.ok(FX_DEFAULTS[2][0] <= -3, "Reverb 1 pre-delay");
  assert.ok(FX_DEFAULTS[11][0] <= -3, "Reverb 2 pre-delay");
});
