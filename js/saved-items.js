import { normalizePreset } from "./preset.js";

export const SAVED_BRIEFS_KEY = "surge-preset-studio.saved-briefs.v1";
export const SAVED_PRESETS_KEY = "surge-preset-studio.saved-presets.v1";
export const SAVED_BRIEFS_LIMIT = 50;
export const SAVED_PRESETS_LIMIT = 50;

const STORAGE_ERROR = "Could not save to browser local storage. Check storage permissions or free some space.";
let fallbackIdCounter = 0;

function cleanText(value, label, maxLength, minLength = 0) {
  if (typeof value !== "string") throw new Error(`${label} must be a string.`);
  const cleaned = value.trim();
  if (cleaned.length < minLength) {
    if (minLength === 1) throw new Error(`${label} is required.`);
    throw new Error(`${label} must be at least ${minLength} characters.`);
  }
  if (cleaned.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return cleaned;
}

function cleanId(value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("A saved item must have an id.");
  return value.trim();
}

function cleanCreatedAt(value) {
  const cleaned = typeof value === "string" ? value.trim() : "";
  if (!cleaned || !Number.isFinite(Date.parse(cleaned))) {
    throw new Error("A saved item must have a valid creation date.");
  }
  return cleaned;
}

function createId() {
  const crypto = globalThis.crypto;
  if (crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  fallbackIdCounter += 1;
  const randomSuffix = Math.random().toString(36).slice(2);
  return `${Date.now()}-${randomSuffix}-${fallbackIdCounter.toString(36)}`;
}

function readItems(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== "function") return [];
    const serialized = storage.getItem(key);
    if (serialized === null || serialized === undefined) return [];
    const parsed = JSON.parse(serialized);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeItems(storage, key, items) {
  try {
    if (!storage || typeof storage.setItem !== "function") throw new Error("Storage is unavailable.");
    storage.setItem(key, JSON.stringify(items));
  } catch {
    throw new Error(STORAGE_ERROR);
  }
}

function normalizeBriefFields({ name, description, brief, category, character }) {
  return {
    name: cleanText(name, "Sound brief name", 60, 1),
    description: cleanText(description, "Sound brief description", 240),
    brief: cleanText(brief, "Sound brief", 4000, 12),
    category: cleanText(category, "Sound brief category", 40),
    character: cleanText(character, "Sound brief character", 40),
  };
}

function normalizeSoundBrief(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  try {
    return {
      id: cleanId(raw.id),
      ...normalizeBriefFields({
        name: raw.name,
        description: raw.description === undefined ? "" : raw.description,
        brief: raw.brief,
        category: raw.category,
        character: raw.character,
      }),
      createdAt: cleanCreatedAt(raw.createdAt),
    };
  } catch {
    return null;
  }
}

function normalizePresetForStorage(raw) {
  // Round-tripping the validated value removes undefined optional properties, so
  // the returned item and a subsequently loaded item have exactly the same shape.
  return JSON.parse(JSON.stringify(normalizePreset(raw)));
}

function normalizeSavedPresetFields({ name, description, preset, model }) {
  return {
    name: cleanText(name, "Saved preset name", 60, 1),
    description: cleanText(description, "Saved preset description", 240),
    preset: normalizePresetForStorage(preset),
    model: cleanText(model, "Saved preset model", Number.POSITIVE_INFINITY),
  };
}

function normalizeSavedPreset(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  try {
    return {
      id: cleanId(raw.id),
      ...normalizeSavedPresetFields({
        name: raw.name,
        description: raw.description === undefined ? "" : raw.description,
        preset: raw.preset,
        model: raw.model === undefined ? "" : raw.model,
      }),
      createdAt: cleanCreatedAt(raw.createdAt),
    };
  } catch {
    return null;
  }
}

function assertCapacity(items, limit, label) {
  if (items.length >= limit) {
    throw new Error(`You can save up to ${limit} ${label}. Delete one before saving another.`);
  }
}

export function listSoundBriefs(storage = globalThis.localStorage) {
  return readItems(storage, SAVED_BRIEFS_KEY).map(normalizeSoundBrief).filter(Boolean);
}

export function saveSoundBrief(
  { name, description = "", brief, category, character },
  storage = globalThis.localStorage,
) {
  const fields = normalizeBriefFields({ name, description, brief, category, character });
  const items = listSoundBriefs(storage);
  assertCapacity(items, SAVED_BRIEFS_LIMIT, "sound briefs");
  const item = {
    id: createId(),
    ...fields,
    createdAt: new Date().toISOString(),
  };
  writeItems(storage, SAVED_BRIEFS_KEY, [item, ...items]);
  return item;
}

export function deleteSoundBrief(id, storage = globalThis.localStorage) {
  const remaining = listSoundBriefs(storage).filter((item) => item.id !== id);
  writeItems(storage, SAVED_BRIEFS_KEY, remaining);
  return remaining;
}

export function listSavedPresets(storage = globalThis.localStorage) {
  return readItems(storage, SAVED_PRESETS_KEY).map(normalizeSavedPreset).filter(Boolean);
}

export function saveSavedPreset(
  { name, description = "", preset, model = "" },
  storage = globalThis.localStorage,
) {
  const fields = normalizeSavedPresetFields({ name, description, preset, model });
  const items = listSavedPresets(storage);
  assertCapacity(items, SAVED_PRESETS_LIMIT, "saved presets");
  const item = {
    id: createId(),
    ...fields,
    createdAt: new Date().toISOString(),
  };
  writeItems(storage, SAVED_PRESETS_KEY, [item, ...items]);
  return item;
}

export function deleteSavedPreset(id, storage = globalThis.localStorage) {
  const remaining = listSavedPresets(storage).filter((item) => item.id !== id);
  writeItems(storage, SAVED_PRESETS_KEY, remaining);
  return remaining;
}
