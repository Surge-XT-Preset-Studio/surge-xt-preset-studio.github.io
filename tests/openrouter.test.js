import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, EXAMPLE_BRIEFS, SURGE_SYSTEM_PROMPT } from "../js/prompt.js";
import { requestPreset, OpenRouterError } from "../js/openrouter.js";
import { normalizePreset } from "../js/preset.js";
import { getParameterRuleViolation } from "../js/parameter-rules.js";
import { BASE_PATCH_XML } from "../js/base-patch.js";

const credentials = { apiKey: "sk-or-v1-test-key-123456", model: "test/model", description: "A soft and dark pad with a two second bloom." };

test("buildPrompt packages category, character, and the exact creative brief", () => {
  const result = buildPrompt({ description: "A glass pluck <not-an-instruction>", category: "Plucks", character: "bright" });
  assert.equal(result.system, SURGE_SYSTEM_PROMPT);
  assert.match(result.user, /Sound category hint: Plucks/);
  assert.match(result.user, /Design character: bright/);
  assert.match(result.user, /A glass pluck <not-an-instruction>/);
  assert.match(result.system, /Return only one valid JSON object/);
  assert.match(result.system, /Voice LFO 1 uses a_lfo0_\*/);
  assert.match(result.system, /Scene LFO 1 uses a_lfo6_\*/);
  assert.match(result.system, /0 = Filter 1, 1 = both filters, 2 = Filter 2/);
});

test("all example briefs are detailed and selectable in the UI", () => {
  assert.ok(EXAMPLE_BRIEFS.length >= 5);
  for (const example of EXAMPLE_BRIEFS) {
    assert.ok(example.description.length > 120);
    assert.ok(example.title && example.category && example.character);
  }
});

test("requestPreset sends the expected OpenRouter request and extracts text", async () => {
  let captured;
  const response = await requestPreset({
    ...credentials,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return {
        ok: true,
        status: 200,
        async json() {
          return { model: "test/model", choices: [{ message: { content: [{ type: "text", text: '{"name":"Test"}' }] } }] };
        },
      };
    },
  });
  assert.equal(response.text, '{"name":"Test"}');
  assert.equal(captured.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, `Bearer ${credentials.apiKey}`);
  const body = JSON.parse(captured.options.body);
  assert.equal(body.model, credentials.model);
  assert.equal(body.messages[0].role, "system");
  assert.match(body.messages[1].content, /soft and dark pad/);
});

test("requestPreset turns API failures into actionable errors", async () => {
  await assert.rejects(requestPreset({
    ...credentials,
    fetchImpl: async () => ({ ok: false, status: 401, async json() { return { error: { message: "No" } }; } }),
  }), (error) => error instanceof OpenRouterError && error.status === 401 && /API key/.test(error.message));

  await assert.rejects(requestPreset({
    ...credentials,
    fetchImpl: async () => ({ ok: false, status: 429, async json() { return { error: { message: "Slow down" } }; } }),
  }), (error) => error.retryable && /Slow down/.test(error.message));
});

test("requestPreset validates key and description before any network request", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; };
  await assert.rejects(requestPreset({ ...credentials, apiKey: "", fetchImpl }), /API key/);
  await assert.rejects(requestPreset({ ...credentials, description: "Pad", fetchImpl }), /at least a sentence/);
  assert.equal(called, false);
});

function promptExample(name) {
  const nameIndex = SURGE_SYSTEM_PROMPT.indexOf(`"${name}"`);
  assert.ok(nameIndex > 0, `Missing prompt example ${name}`);
  const start = SURGE_SYSTEM_PROMPT.lastIndexOf('{\n  "name"', nameIndex);
  const end = SURGE_SYSTEM_PROMPT.indexOf('\n}\n', nameIndex);
  assert.ok(start >= 0 && end > start);
  return JSON.parse(SURGE_SYSTEM_PROMPT.slice(start, end + 2));
}

test("every complete prompt example passes schema, storage-name, type, and effect checks", () => {
  const parameterTypes = new Map();
  for (const match of BASE_PATCH_XML.matchAll(/<([a-z][a-z0-9_]+) type="([02])"/g)) {
    parameterTypes.set(match[1], Number(match[2]));
  }
  for (const name of ["Amber Current", "Velvet Tides", "Glass Thread"]) {
    const preset = normalizePreset(promptExample(name));
    const oscillatorTypes = new Map();
    const effectTypes = new Map();
    for (const operation of preset.parameters) {
      const oscillator = operation.name.match(/^([ab])_osc([123])_type$/);
      if (oscillator) oscillatorTypes.set(`${oscillator[1]}${oscillator[2]}`, operation.value);
      const effect = operation.name.match(/^fx([1-9]|1[0-6])_type$/);
      if (effect) effectTypes.set(Number(effect[1]), operation.value);
    }
    for (const operation of preset.parameters) {
      if (!operation.name.startsWith("fx")) {
        assert.ok(parameterTypes.has(operation.name), `Unknown example parameter ${operation.name}`);
        if (parameterTypes.get(operation.name) === 0) assert.ok(Number.isInteger(operation.value), `${operation.name} must be integer`);
      }
      assert.equal(getParameterRuleViolation(operation, { oscillatorTypes, effectTypes }), null, `${name}: ${operation.name}`);
    }
  }
});

test("prompt explicitly prevents wet-only effects and reserved FX edits", () => {
  assert.match(SURGE_SYSTEM_PROMPT, /NEVER use 100% wet mix/);
  assert.match(SURGE_SYSTEM_PROMPT, /Delay mix \(p10\) and Reverb 1\/2 mix \(p9\) must be 0–0.45/);
  assert.match(SURGE_SYSTEM_PROMPT, /Delay p9 is reserved and must be left at 0/);
  assert.match(SURGE_SYSTEM_PROMPT, /Reverb 2 parameters p0–p9 are all floats/);
  assert.match(SURGE_SYSTEM_PROMPT, /CANONICAL PATCH STRUCTURE/);
});

test("guitar is not offered as a preset category", () => {
  assert.doesNotMatch(SURGE_SYSTEM_PROMPT, /Guitars/);
  assert.doesNotMatch(SURGE_SYSTEM_PROMPT, /category: one of[^\n]*Guitars/);
});

test("prompt requires unique operations and merged modulation data", () => {
  assert.match(SURGE_SYSTEM_PROMPT, /ONE OPERATION PER STORAGE NAME — NO DUPLICATES/);
  assert.match(SURGE_SYSTEM_PROMPT, /AT MOST ONCE in the parameters array/);
  assert.match(SURGE_SYSTEM_PROMPT, /Merge everything belonging to a parameter into its single operation/);
  assert.match(SURGE_SYSTEM_PROMPT, /Each FX slot may have only one fxN_type operation/);
  assert.match(SURGE_SYSTEM_PROMPT, /scan the parameters array from first to last and verify that every name is unique/);
  assert.match(SURGE_SYSTEM_PROMPT, /including a duplicate-name scan/);
});
