import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLibraryExport, importLibraryItems, LIBRARY_FORMAT, LIBRARY_VERSION } from '../js/library-transfer.js';
import { listSoundBriefs, listSavedPresets, saveSoundBrief, saveSavedPreset, SAVED_BRIEFS_KEY, SAVED_PRESETS_KEY } from '../js/saved-items.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}
const brief = () => ({ id: 'brief-1', name: 'Soft Keys', description: 'Favorite brief', brief: 'A warm electric piano with soft tines.', category: 'Keys', character: 'warm', createdAt: '2026-01-01T00:00:00.000Z' });
const preset = () => ({
  id: 'preset-1', name: 'Soft Preset', description: 'Favorite patch', model: 'test/model', createdAt: '2026-01-01T00:00:00.000Z',
  preset: {
    name: 'Actual Preset Name', category: 'Keys', comment: 'Soft and useful', previewPattern: 'keys',
    parameters: [
      { name: 'volume', value: -8 },
      { name: 'a_osc1_type', value: 0 },
      { name: 'a_filter1_cutoff', value: 32, modulations: [{ source: 'lfo1', depth: 3, sourceIndex: 0 }] },
      { name: 'a_env1_attack', value: -5 },
      { name: 'a_env1_release', value: -1 },
      { name: 'fx13_type', value: 11 },
      { name: 'fx13_p9', value: 0.22 },
    ],
  },
});

test('library export includes both collections with format metadata and no credentials', () => {
  const storage = memoryStorage();
  saveSoundBrief(brief(), storage);
  saveSavedPreset(preset(), storage);
  const exported = buildLibraryExport(storage);
  assert.equal(exported.format, LIBRARY_FORMAT);
  assert.equal(exported.version, LIBRARY_VERSION);
  assert.equal(exported.soundBriefs[0].name, 'Soft Keys');
  assert.equal(exported.presets[0].preset.parameters[2].modulations[0].source, 17);
  assert.equal(JSON.stringify(exported).includes('sk-or-'), false);
});

test('import validates and merges items, preserves metadata, and skips duplicate ids on reimport', () => {
  const source = memoryStorage();
  saveSoundBrief(brief(), source);
  const savedSourcePreset = saveSavedPreset(preset(), source);
  const payload = buildLibraryExport(source);
  const destination = memoryStorage();
  saveSoundBrief({ ...brief(), id: 'existing-brief', name: 'Existing Brief' }, destination);
  saveSavedPreset({ ...preset(), id: 'existing-preset', name: 'Existing Preset' }, destination);

  const first = importLibraryItems(payload, destination);
  assert.deepEqual(first, { briefsImported: 1, presetsImported: 1, skipped: 0 });
  const second = importLibraryItems(payload, destination);
  assert.deepEqual(second, { briefsImported: 0, presetsImported: 0, skipped: 2 });
  assert.equal(listSoundBriefs(destination).length, 2);
  assert.equal(listSavedPresets(destination).length, 2);
  const importedPreset = listSavedPresets(destination).find(item => item.id === savedSourcePreset.id);
  assert.equal(importedPreset.name, 'Soft Preset');
  assert.equal(importedPreset.createdAt, savedSourcePreset.createdAt);
  assert.equal(importedPreset.preset.parameters[2].modulations[0].source, 17);
});

test('invalid payloads and duplicate ids are rejected without changing existing data', () => {
  const storage = memoryStorage();
  saveSoundBrief(brief(), storage);
  assert.throws(() => importLibraryItems({ format: 'wrong', version: 1, soundBriefs: [], presets: [] }, storage), /format or version/);
  assert.throws(() => importLibraryItems({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, soundBriefs: [brief(), brief()], presets: [] }, storage), /duplicate id/);
  assert.equal(listSoundBriefs(storage).length, 1);
  assert.throws(() => importLibraryItems({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, soundBriefs: [{ ...brief(), name: '' }], presets: [] }, storage), /name/);
  assert.equal(listSoundBriefs(storage).length, 1);
});

test('final storage failures use a helpful error and do not partially validate into real storage', () => {
  const failing = {
    getItem: () => null,
    setItem: () => { throw new Error('Quota exceeded'); },
    removeItem: () => {},
  };
  assert.throws(() => importLibraryItems({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, soundBriefs: [brief()], presets: [preset()] }, failing), /Could not save to browser local storage/);
});

test('import enforces item limits and leaves existing collections untouched', () => {
  const storage = memoryStorage();
  saveSoundBrief(brief(), storage);
  const tooMany = Array.from({ length: 51 }, (_, index) => ({ ...brief(), id: `brief-${index}` }));
  assert.throws(() => importLibraryItems({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, soundBriefs: tooMany, presets: [] }, storage), /more items than the app supports/);
  assert.equal(listSoundBriefs(storage).length, 1);
});
