import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, EXAMPLE_BRIEFS, SURGE_SYSTEM_PROMPT } from "../js/prompt.js";
import { requestPreset, OpenRouterError } from "../js/openrouter.js";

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
