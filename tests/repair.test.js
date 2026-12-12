import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRepairPrompt, canRepairCandidate, MAX_REPAIR_ATTEMPTS } from '../js/repair.js';
import { PresetValidationError } from '../js/preset.js';
import { requestPreset } from '../js/openrouter.js';

const candidate = {
  description: 'A warm pad with a slow attack and gentle chorus.',
  category: 'Pads',
  character: 'warm',
  responseText: '{"name":"Broken"}',
  preset: { name: 'Broken', parameters: [{ name: 'a_osc1_waveform', value: 99 }] },
  error: new PresetValidationError('Unknown Surge parameter “a_osc1_waveform”.'),
  attempts: 0,
};

test('repair prompt includes the brief, exact validation feedback, and offending JSON', () => {
  const prompt = buildRepairPrompt(candidate);
  assert.match(prompt.system, /VALIDATION-REPAIR MODE/);
  assert.match(prompt.system, /HARD VALIDATION LIMITS/);
  assert.match(prompt.user, /warm pad with a slow attack/);
  assert.match(prompt.user, /Unknown Surge parameter “a_osc1_waveform”/);
  assert.match(prompt.user, /"a_osc1_waveform"/);
  assert.match(prompt.user, /Repair attempt: 1/);
  assert.match(prompt.user, /Return the complete corrected JSON object/);
});

test('remove and simplify strategies have distinct instructions', () => {
  const remove = buildRepairPrompt({ ...candidate, mode: 'remove' });
  const simplify = buildRepairPrompt({ ...candidate, mode: 'simplify' });
  assert.match(remove.user, /conservative removal strategy/);
  assert.match(remove.user, /Do not rename anything/);
  assert.match(simplify.user, /simpler valid patch/);
  assert.match(simplify.user, /12–35 edits/);
  assert.notEqual(remove.user, simplify.user);
});

test('repair candidates are capped by attempts and safe payload size', () => {
  assert.equal(canRepairCandidate(candidate), true);
  assert.equal(canRepairCandidate({ ...candidate, attempts: MAX_REPAIR_ATTEMPTS }), false);
  assert.equal(canRepairCandidate({ ...candidate, preset: { text: 'x'.repeat(120_001) } }), false);
  assert.equal(canRepairCandidate(null), false);
  assert.throws(() => buildRepairPrompt({ ...candidate, preset: { text: 'x'.repeat(120_001) } }), /too large/);
});

test('OpenRouter sends a repair override and lower temperature without changing the request contract', async () => {
  const promptOverride = buildRepairPrompt(candidate);
  let body;
  await requestPreset({
    apiKey: 'sk-or-v1-test-key-123456',
    model: 'test/model',
    description: candidate.description,
    promptOverride,
    temperature: 0.18,
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: '{"name":"Fixed"}' } }] }; } };
    },
  });
  assert.equal(body.messages[0].content, promptOverride.system);
  assert.equal(body.messages[1].content, promptOverride.user);
  assert.equal(body.temperature, 0.18);
});
