export const SUPPORTED_OSCILLATOR_TYPES = Object.freeze([0, 1, 5, 6, 8, 9, 10, 11]);
export const SUPPORTED_FILTER_TYPES = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 23, 24]);
export const SUPPORTED_EFFECT_TYPES = Object.freeze([0, 1, 2, 3, 5, 6, 9, 11, 12, 19, 20, 23, 24, 26, 27]);

const enumRules = [
  [/^character$/, [0, 1, 2], "Character must be 0 (warm), 1 (neutral), or 2 (bright)."],
  [/^scenemode$/, [0, 1, 2, 3], "Scene mode must be an integer from 0–3."],
  [/^fx_disable$/, [0, 1], "fx_disable must be 0 or 1."],
  [/^fx_bypass$/, [0, 1, 2, 3], "fx_bypass must be an integer from 0–3."],
  [/^[ab]_polymode$/, [0, 1, 2, 3, 4, 5], "Play mode must be an integer from 0–5."],
  [/^[ab]_fm_switch$/, [0, 1, 2, 3], "FM routing must be an integer from 0–3."],
  [/^[ab]_(?:mute|solo)_(?:o[123]|noise|ring12|ring23)$/, [0, 1], "Mute and solo parameters must be 0 or 1."],
  [/^[ab]_route_(?:o[123]|noise|ring12|ring23)$/, [0, 1, 2], "Oscillator/mixer route must be 0 (Filter 1), 1 (Both), or 2 (Filter 2)."],
  [/^[ab]_osc[123]_type$/, SUPPORTED_OSCILLATOR_TYPES, "Oscillator type must be one of 0, 1, 5, 6, 8, 9, 10, or 11 (external-wavetable/audio-input types are not supported)."],
  [/^[ab]_osc[123]_(?:keytrack|retrigger)$/, [0, 1], "Oscillator keytrack and retrigger must be 0 or 1."],
  [/^[ab]_filter[12]_type$/, SUPPORTED_FILTER_TYPES, "Filter type is not in the generator's supported filter list."],
  [/^[ab]_(?:f2_cf_is_offset|f2_link_resonance)$/, [0, 1], "Filter-link switches must be 0 or 1."],
  [/^[ab]_env[12]_(?:attack_shape|decay_shape|release_shape)$/, [0, 1, 2], "Envelope shapes must be 0, 1, or 2."],
  [/^[ab]_env[12]_mode$/, [0, 1], "Envelope mode must be 0 (digital) or 1 (analog)."],
  [/^[ab]_lfo(?:[0-9]|1[01])_shape$/, [0, 1, 2, 3, 4, 5, 6], "LFO shape must be an integer from 0–6; step/MSEG/formula data is not supported."],
  [/^[ab]_lfo(?:[0-9]|1[01])_trigmode$/, [0, 1, 2], "LFO trigger mode must be 0, 1, or 2."],
  [/^[ab]_lfo(?:[0-9]|1[01])_unipolar$/, [0, 1], "LFO unipolar must be 0 or 1."],
  [/^[ab]_ws_type$/, [0, 1, 2, 3, 4, 5], "Waveshaper type must be an integer from 0–5."],
  [/^[ab]_fb_config$/, [0, 1, 2, 3, 4, 5, 6, 7], "Filter configuration must be an integer from 0–7."],
];

const rangeRules = [
  [/^volume$/, -60, 0, "Master volume must be between -60 and 0 dB."],
  [/^polylimit$/, 1, 16, "Polyphony must be between 1 and 16."],
  [/^splitkey$/, 0, 127, "Split key must be a MIDI note from 0–127."],
  [/^[ab]_(?:octave|osc[123]_octave)$/, -3, 3, "Octave shifts must be between -3 and +3."],
  [/^[ab]_(?:pitch|osc[123]_pitch)$/, -48, 48, "Pitch/detune values must be between -48 and +48 semitones."],
  [/^[ab]_portamento$/, -8, 8, "Portamento must use log2 seconds from -8 to +8."],
  [/^[ab]_fm_depth$/, -60, 12, "FM depth must be between -60 and +12."],
  [/^[ab]_(?:drift|vca_velsense)$/, 0, 1, "Drift and velocity sensitivity must be between 0 and 1."],
  [/^[ab]_(?:noisecol|pan|f_balance)$/, -1, 1, "Noise color, pan, and filter balance must be between -1 and +1."],
  [/^[ab]_ktrkroot$/, 0, 127, "Keytrack root must be a MIDI note from 0–127."],
  [/^[ab]_(?:volume|vca_level)$/, 0, 1, "Scene and VCA levels must be between 0 and 1."],
  [/^[ab]_pan2$/, 0, 1, "Stereo width must be between 0 and 1."],
  [/^[ab]_send_fx_[1-4]$/, 0, 1, "Effect sends must be between 0 and 1."],
  [/^[ab]_level_(?:o[123]|noise|ring12|ring23|pfg)$/, 0, 1, "Mixer levels must be between 0 and 1."],
  [/^[ab]_pbrange_(?:up|dn)$/, 0, 24, "Pitch-bend range must be between 0 and 24 semitones."],
  [/^[ab]_feedback$/, 0, 1, "Filter feedback must be between 0 and 1."],
  [/^[ab]_lowcut$/, -72, 24, "Low cut must use Surge's internal range from -72 to +24."],
  [/^[ab]_ws_drive$/, 0, 1, "Waveshaper drive must be between 0 and 1."],
  [/^[ab]_filter[12]_subtype$/, 0, 15, "Filter subtype must be an integer from 0–15."],
  [/^[ab]_filter[12]_cutoff$/, -60, 70, "Filter cutoff must use Surge's internal range from -60 to +70."],
  [/^[ab]_filter[12]_(?:resonance|keytrack)$/, 0, 1, "Filter resonance and keytrack must be between 0 and 1."],
  [/^[ab]_filter[12]_envmod$/, -96, 96, "Filter envelope depth must be between -96 and +96."],
  [/^[ab]_env[12]_(?:attack|decay|release)$/, -8, 8, "Envelope attack, decay, and release must use log2 seconds from -8 to +8."],
  [/^[ab]_env[12]_sustain$/, 0, 1, "Envelope sustain must be between 0 and 1."],
  [/^[ab]_lfo(?:[0-9]|1[01])_rate$/, -10, 10, "LFO rate must use Surge's internal range from -10 to +10."],
  [/^[ab]_lfo(?:[0-9]|1[01])_(?:phase|magnitude)$/, 0, 1, "LFO phase and magnitude must be between 0 and 1."],
  [/^[ab]_lfo(?:[0-9]|1[01])_deform$/, -1, 1, "LFO deform must be between -1 and +1."],
  [/^[ab]_lfo(?:[0-9]|1[01])_(?:delay|attack|hold|decay|release)$/, -8, 8, "LFO envelope times must use log2 seconds from -8 to +8."],
  [/^[ab]_lfo(?:[0-9]|1[01])_sustain$/, 0, 1, "LFO sustain must be between 0 and 1."],
  [/^[ab]_osc[123]_param[0-5]$/, -10, 10, "Oscillator parameters 0–5 must stay between -10 and +10."],
  [/^[ab]_osc[123]_param6$/, 1, 8, "Oscillator unison/voice count must be an integer from 1–8."],
  [/^fx(?:[1-9]|1[0-6])_p(?:[0-9]|1[01])$/, -100, 100, "Effect parameters must stay between -100 and +100."],
];

/** Return one actionable rule violation, or null when the operation is allowed. */
export function getParameterRuleViolation(operation, { oscillatorTypes = new Map() } = {}) {
  const { name, value } = operation;
  for (const [pattern, values, message] of enumRules) {
    if (pattern.test(name) && !values.includes(value)) return message;
  }
  for (const [pattern, min, max, message] of rangeRules) {
    if (pattern.test(name) && (value < min || value > max)) return `${message} Received ${value}.`;
  }

  const oscillator = name.match(/^([ab])_osc([123])_param([0-5])$/);
  if (oscillator) {
    const type = oscillatorTypes.get(`${oscillator[1]}${oscillator[2]}`) ?? 0;
    if (type === 0) {
      const parameterIndex = Number(oscillator[3]);
      if (parameterIndex === 0 && (value < -1 || value > 1)) {
        return `Classic oscillator shape (param0) must be between -1 and +1. Received ${value}.`;
      }
      if ([1, 2, 5].includes(parameterIndex) && (value < 0 || value > 1)) {
        return `Classic oscillator param${parameterIndex} must be between 0 and 1. Received ${value}.`;
      }
    }
  }
  return null;
}
