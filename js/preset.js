import { BASE_PATCH_REVISION, BASE_PATCH_XML } from "./base-patch.js";
import { getParameterRuleViolation, SUPPORTED_EFFECT_TYPES } from "./parameter-rules.js";

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_OPERATIONS = 180;
const MAX_MODULATIONS = 128;
const PARAMETER_NAME = /^[a-z][a-z0-9_]{0,80}$/;
const FX_PARAMETER = /^fx([1-9]|1[0-6])_(type|p(?:[0-9]|1[01]))$/;
const CATEGORIES = new Set([
  "Basses", "Brass", "Chords", "FX", "Guitars", "Keys", "Leads", "Pads",
  "Percussion", "Plucks", "Polysynths", "Sequences", "Winds",
]);
const PATTERNS = new Set(["chords", "arpeggio", "bass", "lead", "keys", "pluck"]);

export const MODULATION_SOURCES = Object.freeze({
  velocity: 1,
  keytrack: 2,
  polyaftertouch: 3,
  aftertouch: 4,
  pitchbend: 5,
  modwheel: 6,
  macro1: 7,
  macro2: 8,
  macro3: 9,
  macro4: 10,
  macro5: 11,
  macro6: 12,
  macro7: 13,
  macro8: 14,
  ampenvelope: 15,
  filterenvelope: 16,
  lfo1: 17,
  lfo2: 18,
  lfo3: 19,
  lfo4: 20,
  lfo5: 21,
  lfo6: 22,
  scenelfo1: 23,
  scenelfo2: 24,
  scenelfo3: 25,
  scenelfo4: 26,
  scenelfo5: 27,
  scenelfo6: 28,
  timbre: 29,
  releasevelocity: 30,
  random: 31,
  randomunipolar: 32,
  alternate: 33,
  alternateunipolar: 34,
  breath: 35,
  expression: 36,
  sustain: 37,
  lowestkey: 38,
  highestkey: 39,
  latestkey: 40,
});

const FX_INTEGER_PARAMETERS = {
  1: new Set([9]),
  2: new Set([1, 11]),
  5: new Set([11]),
  9: new Set([8, 9, 10, 11]),
  11: new Set([0, 1, 11]),
  12: new Set([0, 1, 11]),
};

// Audible, conservative starting points for the most commonly requested effects.
// The model can override any of these with explicit parameter edits.
const FX_DEFAULTS = {
  1: [-2, -2, 0.5, 0, -60, 70, -7, 0, 0, 0, 1, 0],
  2: [-5, 3, 0.5, 0, 0.5, -24, 0, 10, 0, 1, 0.25, 0],
  5: [-7, -18, 2, 35, 3, 0.7, 2, 30, 2, 40, -5, 0],
  9: [-6, -2, 0.5, 0.6, -24, 60, 0.2, 12, 0, 0, 0, 0],
  11: [0, 0, 0.35, 0.25, 3.5, 1.5, 3, 0.4, 0.2, 10, 0.3, 0],
  12: [0, 0, 0.25, 0.2, 2.5, 1.2, 3, 0.35, 0.2, 10, 0.25, 0],
  23: [0.25, 0.2, 0.3, 0.2, 0.4, 0, 0.5, 0.5, 0, 0, 0, 0],
  26: [0.35, 0.4, 0.5, 0.3, 0.5, 0.2, 0.3, 0, 0, 0, 0, 0],
};

export class PresetValidationError extends Error {
  constructor(message, issues = []) {
    super(message);
    this.name = "PresetValidationError";
    this.issues = issues.length ? issues : [message];
  }
}

/** Extract a JSON object from a model response, tolerating one surrounding code fence. */
export function extractJsonObject(text) {
  if (typeof text !== "string") {
    throw new PresetValidationError("The model returned no text response.");
  }
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new PresetValidationError("The model response is too large to process safely.");
  }

  let candidate = text.trim();
  const fence = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) candidate = fence[1].trim();

  try {
    return JSON.parse(candidate);
  } catch (directError) {
    const first = candidate.indexOf("{");
    const last = candidate.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(candidate.slice(first, last + 1));
      } catch {
        // Fall through to one consistent, actionable error.
      }
    }
    throw new PresetValidationError(
      "The model did not return valid JSON. Try again or choose a model that follows structured instructions reliably.",
    );
  }
}

function cleanText(value, field, maxLength, { allowEmpty = false } = {}) {
  if (typeof value !== "string") {
    throw new PresetValidationError(`The preset ${field} must be text.`);
  }
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) {
    throw new PresetValidationError(
      `The preset ${field} must contain ${allowEmpty ? "at most" : "1–"}${maxLength} safe characters.`,
    );
  }
  return result;
}

function finiteNumber(value, label) {
  const number = typeof value === "number" ? value : NaN;
  if (!Number.isFinite(number)) {
    throw new PresetValidationError(`${label} must be a finite JSON number.`);
  }
  return number;
}

function normalizeModulation(raw, parameterName) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PresetValidationError(`A modulation on ${parameterName} is not an object.`);
  }
  let source = raw.source;
  if (typeof source === "string") {
    const key = source.toLowerCase().replace(/[\s_-]/g, "");
    source = MODULATION_SOURCES[key];
  }
  if (!Number.isInteger(source) || source < 1 || source > 40) {
    throw new PresetValidationError(`Unknown modulation source on ${parameterName}.`);
  }
  const depth = finiteNumber(raw.depth, `Modulation depth on ${parameterName}`);
  if (Math.abs(depth) > 1000) {
    throw new PresetValidationError(`Modulation depth on ${parameterName} is outside safe limits.`);
  }
  const sourceIndex = raw.source_index ?? raw.sourceIndex ?? 0;
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex > 15) {
    throw new PresetValidationError(`Modulation source_index on ${parameterName} must be 0–15.`);
  }
  return {
    source,
    depth,
    sourceIndex,
    muted: raw.muted === true,
  };
}

function normalizeOperation(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PresetValidationError("Every parameter edit must be an object.");
  }
  if (typeof raw.name !== "string" || !PARAMETER_NAME.test(raw.name)) {
    throw new PresetValidationError(`Invalid Surge parameter name: ${String(raw.name || "(missing)")}`);
  }
  const value = finiteNumber(raw.value, raw.name);
  if (Math.abs(value) > 100000) {
    throw new PresetValidationError(`${raw.name} is outside the supported numeric range.`);
  }
  if (raw.valueType !== undefined && !["integer", "float"].includes(raw.valueType)) {
    throw new PresetValidationError(`${raw.name}.valueType must be “integer” or “float”.`);
  }
  for (const flag of ["temposync", "deactivated"]) {
    if (raw[flag] !== undefined && typeof raw[flag] !== "boolean") {
      throw new PresetValidationError(`${raw.name}.${flag} must be true or false.`);
    }
  }
  const modulations = raw.modulations === undefined
    ? undefined
    : (Array.isArray(raw.modulations) ? raw.modulations : null);
  if (modulations === null || (modulations && modulations.length > 12)) {
    throw new PresetValidationError(`${raw.name} must have an array of at most 12 modulations.`);
  }
  return {
    name: raw.name,
    value,
    valueType: raw.valueType,
    temposync: raw.temposync,
    deactivated: raw.deactivated,
    modulations: modulations?.map((item) => normalizeModulation(item, raw.name)),
  };
}

/** Normalize and validate the model-facing schema without touching the DOM. */
export function normalizePreset(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PresetValidationError("The model response must be one JSON object.");
  }
  if (raw.preset && typeof raw.preset === "object") raw = raw.preset;

  const name = cleanText(raw.name, "name", 48);
  const category = cleanText(raw.category, "category", 24);
  if (!CATEGORIES.has(category)) {
    throw new PresetValidationError(`Unknown preset category “${category}”. Choose a factory-style category.`);
  }
  const comment = cleanText(raw.comment ?? "", "comment", 400, { allowEmpty: true });
  const previewPattern = raw.previewPattern ?? "chords";
  if (typeof previewPattern !== "string" || !PATTERNS.has(previewPattern)) {
    throw new PresetValidationError("previewPattern must be chords, arpeggio, bass, lead, keys, or pluck.");
  }

  let operationsInput = raw.parameters;
  if (operationsInput && !Array.isArray(operationsInput) && typeof operationsInput === "object") {
    operationsInput = Object.entries(operationsInput).map(([parameterName, value]) => ({ name: parameterName, value }));
  }
  if (!Array.isArray(operationsInput) || operationsInput.length < 4 || operationsInput.length > MAX_OPERATIONS) {
    throw new PresetValidationError(`The preset needs 4–${MAX_OPERATIONS} parameter edits.`);
  }

  const names = new Set();
  let modulationCount = 0;
  const operations = operationsInput.map((item) => {
    const operation = normalizeOperation(item);
    if (names.has(operation.name)) {
      throw new PresetValidationError(`Parameter ${operation.name} was edited more than once.`);
    }
    names.add(operation.name);
    modulationCount += operation.modulations?.length || 0;
    if (modulationCount > MAX_MODULATIONS) {
      throw new PresetValidationError(`The preset exceeds the ${MAX_MODULATIONS}-routing safety limit.`);
    }
    return operation;
  });

  const fxSlots = new Set();
  for (const operation of operations) {
    const match = operation.name.match(FX_PARAMETER);
    if (!match) continue;
    const slot = Number(match[1]);
    if (match[2] === "type") {
      if (!Number.isInteger(operation.value) || !SUPPORTED_EFFECT_TYPES.includes(operation.value)) {
        throw new PresetValidationError(`${operation.name} must be an integer effect type from the supported list: ${SUPPORTED_EFFECT_TYPES.join(", ")}.`);
      }
      fxSlots.add(slot);
    }
  }
  for (const operation of operations) {
    const match = operation.name.match(FX_PARAMETER);
    if (match && !fxSlots.has(Number(match[1]))) {
      throw new PresetValidationError(`Set fx${match[1]}_type when editing effect slot ${match[1]}.`);
    }
  }

  return { name, category, comment, previewPattern, parameters: operations };
}

function directChild(parent, tagName) {
  for (const child of parent.children) {
    if (child.tagName === tagName) return child;
  }
  return null;
}

function parseXml(xml) {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const parserError = document.querySelector("parsererror");
  if (parserError) {
    const detail = parserError.textContent.replace(/\s+/g, " ").trim().slice(0, 240);
    throw new PresetValidationError(`The patch XML could not be parsed${detail ? `: ${detail}` : "."}`);
  }
  return document;
}

function effectValueType(effectType, parameterIndex, operation) {
  if (operation.valueType) return operation.valueType === "integer" ? 0 : 2;
  return FX_INTEGER_PARAMETERS[effectType]?.has(parameterIndex) ? 0 : 2;
}

function ensureEffectSlot(document, parameters, slot, effectType) {
  const prefix = `fx${slot}`;
  if (directChild(parameters, `${prefix}_type`)) return;
  const anchor = directChild(parameters, "a_octave");
  const defaults = FX_DEFAULTS[effectType] || Array(12).fill(0);

  const typeNode = document.createElement(`${prefix}_type`);
  typeNode.setAttribute("type", "0");
  typeNode.setAttribute("value", String(effectType));
  parameters.insertBefore(typeNode, anchor);

  for (let index = 0; index < 12; index += 1) {
    const node = document.createElement(`${prefix}_p${index}`);
    const valueType = FX_INTEGER_PARAMETERS[effectType]?.has(index) ? 0 : 2;
    const value = defaults[index] ?? 0;
    node.setAttribute("type", String(valueType));
    node.setAttribute("value", valueType === 0 ? String(Math.round(value)) : Number(value).toFixed(14));
    parameters.insertBefore(node, anchor);
  }
}

function serializeNumber(value, valueType) {
  return valueType === 0 ? String(value) : value.toFixed(14);
}

/**
 * Apply a normalized response to the complete factory patch and return final XML.
 * Structural validation is deliberately repeated after serialization.
 */
export function buildPresetXml(rawPreset, baseXml = BASE_PATCH_XML) {
  const preset = normalizePreset(rawPreset);
  const document = parseXml(baseXml);
  const root = document.documentElement;
  if (root.tagName !== "patch" || Number(root.getAttribute("revision")) !== BASE_PATCH_REVISION) {
    throw new PresetValidationError(`The base template must be Surge patch revision ${BASE_PATCH_REVISION}.`);
  }
  const meta = directChild(root, "meta");
  const parameters = directChild(root, "parameters");
  if (!meta || !parameters || parameters.children.length < 500) {
    throw new PresetValidationError("The base template is missing required Surge data.");
  }

  meta.setAttribute("name", preset.name);
  meta.setAttribute("category", preset.category);
  meta.setAttribute("comment", preset.comment);
  meta.setAttribute("author", "Surge XT Preset Studio");

  const effectTypes = new Map();
  const oscillatorTypes = new Map();
  for (const operation of preset.parameters) {
    const effectMatch = operation.name.match(/^fx([1-9]|1[0-6])_type$/);
    if (effectMatch) effectTypes.set(Number(effectMatch[1]), operation.value);
    const oscillatorMatch = operation.name.match(/^([ab])_osc([123])_type$/);
    if (oscillatorMatch) oscillatorTypes.set(`${oscillatorMatch[1]}${oscillatorMatch[2]}`, operation.value);
  }
  for (const [slot, effectType] of [...effectTypes.entries()].sort((a, b) => a[0] - b[0])) {
    ensureEffectSlot(document, parameters, slot, effectType);
  }

  const validationIssues = [];
  const validatedTypes = new Map();
  for (const operation of preset.parameters) {
    const ruleViolation = getParameterRuleViolation(operation, { oscillatorTypes });
    if (ruleViolation) validationIssues.push(`${operation.name}: ${ruleViolation}`);
    const node = directChild(parameters, operation.name);
    if (!node) {
      validationIssues.push(`Unknown Surge parameter “${operation.name}”.`);
      continue;
    }

    let valueType = Number(node.getAttribute("type"));
    const fxMatch = operation.name.match(/^fx([1-9]|1[0-6])_p(\d+)$/);
    if (fxMatch) {
      valueType = effectValueType(effectTypes.get(Number(fxMatch[1])), Number(fxMatch[2]), operation);
    } else if (operation.valueType) {
      validationIssues.push(`valueType can only be overridden for FX parameters (${operation.name}).`);
    }
    if (![0, 2].includes(valueType)) {
      validationIssues.push(`${operation.name} has an unsupported Surge value type.`);
      continue;
    }
    if (valueType === 0 && !Number.isInteger(operation.value)) {
      validationIssues.push(`${operation.name} requires an integer value.`);
    }
    validatedTypes.set(operation, valueType);
  }
  if (validationIssues.length) {
    throw new PresetValidationError(
      `The model returned ${validationIssues.length} validation ${validationIssues.length === 1 ? "issue" : "issues"}.`,
      validationIssues,
    );
  }

  for (const operation of preset.parameters) {
    const node = directChild(parameters, operation.name);
    const valueType = validatedTypes.get(operation);
    node.setAttribute("type", String(valueType));
    node.setAttribute("value", serializeNumber(operation.value, valueType));
    if (operation.temposync !== undefined) node.setAttribute("temposync", operation.temposync ? "1" : "0");
    if (operation.deactivated !== undefined) node.setAttribute("deactivated", operation.deactivated ? "1" : "0");

    if (operation.modulations !== undefined) {
      for (const child of [...node.children]) {
        if (child.tagName === "modrouting") node.removeChild(child);
      }
      for (const modulation of operation.modulations) {
        const routing = document.createElement("modrouting");
        routing.setAttribute("source", String(modulation.source));
        routing.setAttribute("depth", modulation.depth.toFixed(8));
        routing.setAttribute("muted", modulation.muted ? "1" : "0");
        routing.setAttribute("source_index", String(modulation.sourceIndex));
        node.appendChild(routing);
      }
    }
  }

  const serializedDocument = new XMLSerializer().serializeToString(document)
    .replace(/^\s*<\?xml[^>]*\?>/, "");
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>${serializedDocument}`;
  validatePresetXml(xml, preset);
  return { ...preset, xml };
}

/** Re-parse final output and verify required structure and edited values survived. */
export function validatePresetXml(xml, expectedPreset) {
  if (typeof xml !== "string" || xml.length < 1000 || xml.length > MAX_RESPONSE_BYTES * 2) {
    throw new PresetValidationError("Generated XML has an invalid size.");
  }
  const document = parseXml(xml);
  const root = document.documentElement;
  const parameters = directChild(root, "parameters");
  const meta = directChild(root, "meta");
  if (root.tagName !== "patch" || !meta || !parameters || parameters.children.length < 500) {
    throw new PresetValidationError("Generated XML is missing essential Surge patch data.");
  }
  if (expectedPreset) {
    if (meta.getAttribute("name") !== expectedPreset.name || meta.getAttribute("category") !== expectedPreset.category) {
      throw new PresetValidationError("Generated preset metadata failed its round-trip check.");
    }
    for (const operation of expectedPreset.parameters) {
      const node = directChild(parameters, operation.name);
      if (!node || !Number.isFinite(Number(node.getAttribute("value")))) {
        throw new PresetValidationError(`Parameter ${operation.name} failed its round-trip check.`);
      }
      if (Math.abs(Number(node.getAttribute("value")) - operation.value) > 0.0000001) {
        throw new PresetValidationError(`Parameter ${operation.name} changed during serialization.`);
      }
    }
  }
  return true;
}

export function safePresetFilename(name) {
  const cleaned = String(name || "Surge Preset")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 64);
  return `${cleaned || "Surge Preset"}.fxp`;
}
