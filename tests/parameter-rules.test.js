import test from 'node:test';
import assert from 'node:assert/strict';
import { getParameterRuleViolation, SUPPORTED_EFFECT_TYPES } from '../js/parameter-rules.js';

const context = { oscillatorTypes: new Map([['a1', 0]]) };

test('ordinary supported edits pass shared parameter rules', () => {
  const operations = [
    { name: 'volume', value: -8 },
    { name: 'a_filter1_cutoff', value: 28 },
    { name: 'a_filter1_resonance', value: 0.25 },
    { name: 'a_env1_attack', value: -6 },
    { name: 'a_lfo0_rate', value: -1 },
    { name: 'a_osc1_param0', value: -0.25 },
    { name: 'fx13_p10', value: 0.35 },
  ];
  for (const operation of operations) assert.equal(getParameterRuleViolation(operation, context), null);
});

test('invalid enums are rejected with actionable messages', () => {
  assert.match(getParameterRuleViolation({ name: 'a_osc1_type', value: 2 }, context), /external-wavetable/);
  assert.match(getParameterRuleViolation({ name: 'a_filter1_type', value: 34 }, context), /supported filter list/);
  assert.match(getParameterRuleViolation({ name: 'a_lfo0_shape', value: 9 }, context), /0–6/);
  assert.match(getParameterRuleViolation({ name: 'a_mute_o1', value: 0.5 }, context), /0 or 1/);
});

test('numeric limits catch unsafe and invalid values', () => {
  assert.match(getParameterRuleViolation({ name: 'volume', value: 4 }, context), /-60 and 0/);
  assert.match(getParameterRuleViolation({ name: 'a_filter1_resonance', value: 7 }, context), /0 and 1/);
  assert.match(getParameterRuleViolation({ name: 'a_env1_attack', value: 5000 }, context), /log2 seconds/);
  assert.match(getParameterRuleViolation({ name: 'a_send_fx_1', value: 1.4 }, context), /between 0 and 1/);
  assert.match(getParameterRuleViolation({ name: 'fx1_p11', value: 1000 }, context), /-100 and \+100/);
});

test('Classic oscillator ranges depend on the selected oscillator type', () => {
  assert.match(getParameterRuleViolation({ name: 'a_osc1_param0', value: -2 }, context), /Classic oscillator shape/);
  assert.match(getParameterRuleViolation({ name: 'a_osc1_param1', value: 1.2 }, context), /Classic oscillator param1/);
  const modern = { oscillatorTypes: new Map([['a1', 8]]) };
  assert.equal(getParameterRuleViolation({ name: 'a_osc1_param0', value: -2 }, modern), null);
});

test('the supported effect list is explicit rather than a broad numeric range', () => {
  assert.deepEqual([...SUPPORTED_EFFECT_TYPES], [0, 1, 2, 3, 5, 6, 9, 11, 12, 19, 20, 23, 24, 26, 27]);
  assert.equal(SUPPORTED_EFFECT_TYPES.includes(4), false);
  assert.equal(SUPPORTED_EFFECT_TYPES.includes(99), false);
});
