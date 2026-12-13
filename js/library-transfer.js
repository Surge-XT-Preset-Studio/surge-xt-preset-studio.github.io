import {
  listSoundBriefs,
  saveSoundBrief,
  listSavedPresets,
  saveSavedPreset,
  SAVED_BRIEFS_KEY,
  SAVED_PRESETS_KEY,
  SAVED_BRIEFS_LIMIT,
  SAVED_PRESETS_LIMIT,
} from "./saved-items.js";

export const LIBRARY_FORMAT = "surge-xt-preset-studio-library";
export const LIBRARY_VERSION = 1;
export const MAX_LIBRARY_FILE_BYTES = 5 * 1024 * 1024;

function createValidatorStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

export function buildLibraryExport(storage = globalThis.localStorage) {
  return {
    format: LIBRARY_FORMAT,
    version: LIBRARY_VERSION,
    exportedAt: new Date().toISOString(),
    soundBriefs: listSoundBriefs(storage),
    presets: listSavedPresets(storage),
  };
}

function assertUniqueIds(items, label) {
  const ids = new Set();
  for (const item of items) {
    if (typeof item.id !== "string" || !item.id.trim()) {
      throw new Error(`Every saved ${label} needs a unique id.`);
    }
    if (ids.has(item.id)) throw new Error(`The import contains duplicate id “${item.id}”.`);
    ids.add(item.id);
  }
}

function withOriginalMetadata(imported, original) {
  return {
    ...imported,
    id: original.id,
    createdAt: typeof original.createdAt === "string" ? original.createdAt : imported.createdAt,
  };
}

/** Validate and merge an export without replacing existing saved items. */
export function importLibraryItems(payload, storage = globalThis.localStorage) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("This is not a valid Surge XT Preset Studio library file.");
  }
  if (payload.format !== LIBRARY_FORMAT || payload.version !== LIBRARY_VERSION) {
    throw new Error("This library file uses an unsupported format or version.");
  }
  if (!Array.isArray(payload.soundBriefs) || !Array.isArray(payload.presets)) {
    throw new Error("The library file must contain soundBriefs and presets arrays.");
  }
  if (payload.soundBriefs.length > SAVED_BRIEFS_LIMIT || payload.presets.length > SAVED_PRESETS_LIMIT) {
    throw new Error("The library file contains more items than the app supports.");
  }
  assertUniqueIds(payload.soundBriefs, "sound briefs");
  assertUniqueIds(payload.presets, "presets");

  const validator = createValidatorStorage();
  const importedBriefs = payload.soundBriefs.map((item) => withOriginalMetadata(saveSoundBrief(item, validator), item));
  const importedPresets = payload.presets.map((item) => withOriginalMetadata(saveSavedPreset(item, validator), item));
  const existingBriefs = listSoundBriefs(storage);
  const existingPresets = listSavedPresets(storage);
  const briefIds = new Set(existingBriefs.map((item) => item.id));
  const presetIds = new Set(existingPresets.map((item) => item.id));
  const newBriefs = importedBriefs.filter((item) => !briefIds.has(item.id));
  const newPresets = importedPresets.filter((item) => !presetIds.has(item.id));
  const skipped = (importedBriefs.length - newBriefs.length) + (importedPresets.length - newPresets.length);

  if (existingBriefs.length + newBriefs.length > SAVED_BRIEFS_LIMIT) {
    throw new Error(`Importing these briefs would exceed the ${SAVED_BRIEFS_LIMIT}-item limit.`);
  }
  if (existingPresets.length + newPresets.length > SAVED_PRESETS_LIMIT) {
    throw new Error(`Importing these presets would exceed the ${SAVED_PRESETS_LIMIT}-item limit.`);
  }

  try {
    storage.setItem(SAVED_BRIEFS_KEY, JSON.stringify([...existingBriefs, ...newBriefs]));
    storage.setItem(SAVED_PRESETS_KEY, JSON.stringify([...existingPresets, ...newPresets]));
  } catch {
    throw new Error("Could not save to browser local storage. Check storage permissions or free some space.");
  }
  return { briefsImported: newBriefs.length, presetsImported: newPresets.length, skipped };
}
