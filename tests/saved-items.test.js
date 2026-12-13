import test from "node:test";
import assert from "node:assert/strict";
import {
  SAVED_BRIEFS_KEY,
  SAVED_PRESETS_KEY,
  SAVED_BRIEFS_LIMIT,
  SAVED_PRESETS_LIMIT,
  listSoundBriefs,
  saveSoundBrief,
  deleteSoundBrief,
  listSavedPresets,
  saveSavedPreset,
  deleteSavedPreset,
} from "../js/saved-items.js";

const STORAGE_ERROR = "Could not save to browser local storage. Check storage permissions or free some space.";
const CREATED_AT = "2026-01-02T03:04:05.000Z";

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

function briefInput(overrides = {}) {
  return {
    name: "  Midnight Glass  ",
    description: "  A useful reference brief.  ",
    brief: "  A glassy electric piano with a soft attack and a long, dark tail.  ",
    category: "  Keys  ",
    character: "  warm  ",
    ...overrides,
  };
}

function storedBrief(id, overrides = {}) {
  return {
    id,
    name: `Brief ${id}`,
    description: "Description",
    brief: "A sufficiently detailed sound design brief.",
    category: "Keys",
    character: "warm",
    createdAt: CREATED_AT,
    ...overrides,
  };
}

function validPreset() {
  return {
    name: "Velvet Current",
    category: "Leads",
    comment: "A soft lead with slow movement.",
    previewPattern: "lead",
    parameters: [
      { name: "a_osc1_type", value: 0, temposync: false },
      { name: "a_env1_attack", value: -6 },
      { name: "a_env1_release", value: -2, deactivated: false },
      {
        name: "a_filter1_cutoff",
        value: 30,
        modulations: [
          { source: "lfo1", depth: 4, sourceIndex: 2, muted: true },
          { source: "modwheel", depth: -0.5, source_index: 4 },
        ],
      },
      { name: "fx1_type", value: 1, valueType: "integer" },
      { name: "fx1_p0", value: -4, valueType: "float", temposync: true, deactivated: false },
    ],
  };
}

function storedPreset(id, overrides = {}) {
  return {
    id,
    name: `Preset ${id}`,
    description: "Description",
    preset: validPreset(),
    model: "test/model",
    createdAt: CREATED_AT,
    ...overrides,
  };
}

test("exports stable storage keys and limits", () => {
  assert.equal(SAVED_BRIEFS_KEY, "surge-preset-studio.saved-briefs.v1");
  assert.equal(SAVED_PRESETS_KEY, "surge-preset-studio.saved-presets.v1");
  assert.equal(SAVED_BRIEFS_LIMIT, 50);
  assert.equal(SAVED_PRESETS_LIMIT, 50);
});

test("sound briefs persist trimmed, JSON-serializable data and ISO timestamps", () => {
  const storage = createStorage();
  const saved = saveSoundBrief(briefInput(), storage);

  assert.equal(saved.name, "Midnight Glass");
  assert.equal(saved.description, "A useful reference brief.");
  assert.equal(saved.category, "Keys");
  assert.equal(saved.character, "warm");
  assert.ok(saved.id);
  assert.equal(saved.createdAt, new Date(saved.createdAt).toISOString());
  assert.deepEqual(JSON.parse(storage.getItem(SAVED_BRIEFS_KEY)), [saved]);

  const reloaded = createStorage({ [SAVED_BRIEFS_KEY]: storage.getItem(SAVED_BRIEFS_KEY) });
  assert.deepEqual(listSoundBriefs(reloaded), [saved]);

  const withoutDescription = saveSoundBrief(briefInput({ description: undefined }), storage);
  assert.equal(withoutDescription.description, "");
});

test("sound brief validation covers required text and field lengths", () => {
  const storage = createStorage();
  const cases = [
    [{ name: "   " }, /name.*required/i],
    [{ name: "x".repeat(61) }, /60/],
    [{ description: "x".repeat(241) }, /240/],
    [{ brief: "too short" }, /12/],
    [{ brief: "x".repeat(4001) }, /4000/],
    [{ category: 4 }, /category.*string/i],
    [{ character: "x".repeat(41) }, /40/],
  ];
  for (const [override, message] of cases) {
    assert.throws(() => saveSoundBrief(briefInput(override), storage), message);
  }
  assert.equal(storage.getItem(SAVED_BRIEFS_KEY), null);
});

test("brief listing normalizes valid records and ignores malformed entries", () => {
  const storage = createStorage();
  storage.setItem(SAVED_BRIEFS_KEY, JSON.stringify([
    null,
    "not an object",
    storedBrief("valid", {
      name: "  Trimmed name  ",
      description: "  Trimmed description  ",
      category: "  Pads  ",
      character: "  neutral  ",
      createdAt: ` ${CREATED_AT} `,
      ignored: "extra data",
    }),
    storedBrief("missing-name", { name: "" }),
    storedBrief("short-brief", { brief: "short" }),
    storedBrief("bad-date", { createdAt: "not a date" }),
    storedBrief("", { id: "" }),
  ]));

  assert.deepEqual(listSoundBriefs(storage), [{
    id: "valid",
    name: "Trimmed name",
    description: "Trimmed description",
    brief: "A sufficiently detailed sound design brief.",
    category: "Pads",
    character: "neutral",
    createdAt: CREATED_AT,
  }]);
});

test("invalid JSON, non-arrays, and unreadable storage produce empty lists", () => {
  const storage = createStorage({
    [SAVED_BRIEFS_KEY]: "{broken",
    [SAVED_PRESETS_KEY]: JSON.stringify({ items: [] }),
  });
  assert.deepEqual(listSoundBriefs(storage), []);
  assert.deepEqual(listSavedPresets(storage), []);

  const unreadable = { getItem() { throw new Error("denied"); } };
  assert.deepEqual(listSoundBriefs(unreadable), []);
  assert.deepEqual(listSavedPresets(unreadable), []);
});

test("sound brief saves enforce the 50-item limit without overwriting data", () => {
  const existing = Array.from({ length: SAVED_BRIEFS_LIMIT }, (_, index) => storedBrief(`brief-${index}`));
  const storage = createStorage({ [SAVED_BRIEFS_KEY]: JSON.stringify(existing) });
  const before = storage.getItem(SAVED_BRIEFS_KEY);
  assert.throws(() => saveSoundBrief(briefInput(), storage), /50 sound briefs.*Delete one/i);
  assert.equal(storage.getItem(SAVED_BRIEFS_KEY), before);
});

test("generated ids are unique and deleting a brief removes only its id", () => {
  const storage = createStorage();
  const first = saveSoundBrief(briefInput({ name: "First" }), storage);
  const second = saveSoundBrief(briefInput({ name: "Second" }), storage);
  const third = saveSoundBrief(briefInput({ name: "Third" }), storage);
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);

  const remaining = deleteSoundBrief(second.id, storage);
  assert.equal(remaining.length, 2);
  assert.deepEqual(new Set(remaining.map((item) => item.id)), new Set([first.id, third.id]));
  assert.ok(remaining.every((item) => item.id !== second.id));
  assert.deepEqual(listSoundBriefs(storage), remaining);
});

test("saved presets preserve metadata, operations, valueType, and modulations", () => {
  const storage = createStorage();
  const saved = saveSavedPreset({
    name: "  Favorite lead  ",
    description: "  Keep these edits.  ",
    preset: validPreset(),
    model: "  test/model  ",
  }, storage);

  assert.equal(saved.name, "Favorite lead");
  assert.equal(saved.description, "Keep these edits.");
  assert.equal(saved.model, "test/model");
  assert.equal(saved.createdAt, new Date(saved.createdAt).toISOString());
  assert.deepEqual(listSavedPresets(storage), [saved]);
  assert.deepEqual(JSON.parse(storage.getItem(SAVED_PRESETS_KEY)), [saved]);

  const filter = saved.preset.parameters.find((operation) => operation.name === "a_filter1_cutoff");
  assert.deepEqual(filter.modulations, [
    { source: 17, depth: 4, sourceIndex: 2, muted: true },
    { source: 6, depth: -0.5, sourceIndex: 4, muted: false },
  ]);
  assert.equal(saved.preset.parameters[0].temposync, false);
  assert.equal(saved.preset.parameters[2].deactivated, false);
  assert.equal(saved.preset.parameters[4].valueType, "integer");
  assert.equal(saved.preset.parameters[5].valueType, "float");
  assert.equal(saved.preset.parameters[5].temposync, true);
});

test("saved preset validation rejects bad names, descriptions, and schemas", () => {
  const storage = createStorage();
  const save = (preset = validPreset(), overrides = {}) => saveSavedPreset({
    name: "Valid saved name",
    preset,
    ...overrides,
  }, storage);

  assert.throws(() => save(validPreset(), { name: " " }), /name.*required/i);
  assert.throws(() => save(validPreset(), { name: "x".repeat(61) }), /60/);
  assert.throws(() => save(validPreset(), { description: "x".repeat(241) }), /240/);

  const invalidPreview = validPreset();
  invalidPreview.previewPattern = "drums";
  assert.throws(() => save(invalidPreview), /previewPattern/);

  const tooFew = validPreset();
  tooFew.parameters = tooFew.parameters.slice(0, 3);
  assert.throws(() => save(tooFew), /4/);

  const duplicate = validPreset();
  duplicate.parameters.push({ name: "a_osc1_type", value: 1 });
  assert.throws(() => save(duplicate), /more than once/);

  const badName = validPreset();
  badName.parameters[0].name = "Not-Safe";
  assert.throws(() => save(badName), /parameter name/i);

  const badValue = validPreset();
  badValue.parameters[0].value = Number.NaN;
  assert.throws(() => save(badValue), /finite/);

  const badValueType = validPreset();
  badValueType.parameters[4].valueType = "string";
  assert.throws(() => save(badValueType), /valueType/);

  const badFlag = validPreset();
  badFlag.parameters[0].temposync = "yes";
  assert.throws(() => save(badFlag), /true or false/);

  const tooManyModulations = validPreset();
  tooManyModulations.parameters[3].modulations = Array.from({ length: 13 }, () => ({ source: 17, depth: 1 }));
  assert.throws(() => save(tooManyModulations), /at most 12/);

  const deepModulation = validPreset();
  deepModulation.parameters[3].modulations[0].depth = 1001;
  assert.throws(() => save(deepModulation), /safe limits/);

  const badSourceIndex = validPreset();
  badSourceIndex.parameters[3].modulations[0].sourceIndex = 16;
  assert.throws(() => save(badSourceIndex), /0–15/);

  assert.equal(storage.getItem(SAVED_PRESETS_KEY), null);
});

test("preset listing drops invalid records and normalizes optional fields", () => {
  const storage = createStorage({
    [SAVED_PRESETS_KEY]: JSON.stringify([
      storedPreset("valid", { name: "  A saved preset  ", description: undefined, model: undefined }),
      storedPreset("bad-preview", { preset: { ...validPreset(), previewPattern: "invalid" } }),
      storedPreset("bad-id", { id: 4 }),
      null,
    ]),
  });
  const result = listSavedPresets(storage);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, "valid");
  assert.equal(result[0].name, "A saved preset");
  assert.equal(result[0].description, "");
  assert.equal(result[0].model, "");
});

test("saved presets enforce their limit and deletion removes only one preset", () => {
  const existing = Array.from({ length: SAVED_PRESETS_LIMIT }, (_, index) => storedPreset(`preset-${index}`));
  const fullStorage = createStorage({ [SAVED_PRESETS_KEY]: JSON.stringify(existing) });
  assert.throws(() => saveSavedPreset({ name: "One too many", preset: validPreset() }, fullStorage), /50 saved presets.*Delete one/i);
  assert.equal(listSavedPresets(fullStorage).length, SAVED_PRESETS_LIMIT);

  const storage = createStorage();
  const first = saveSavedPreset({ name: "First", preset: validPreset() }, storage);
  const second = saveSavedPreset({ name: "Second", preset: validPreset() }, storage);
  const remaining = deleteSavedPreset(first.id, storage);
  assert.deepEqual(remaining.map((item) => item.id), [second.id]);
  assert.deepEqual(listSavedPresets(storage), remaining);
});

test("storage write failures use one helpful error for saves and deletes", () => {
  const rawError = new Error("quota exceeded");
  const failing = createStorage();
  failing.setItem = () => { throw rawError; };

  for (const save of [
    () => saveSoundBrief(briefInput(), failing),
    () => saveSavedPreset({ name: "Preset", preset: validPreset() }, failing),
  ]) {
    assert.throws(save, (error) => {
      assert.notEqual(error, rawError);
      assert.equal(error.message, STORAGE_ERROR);
      return true;
    });
  }

  const storage = createStorage();
  const saved = saveSoundBrief(briefInput(), storage);
  storage.setItem = () => { throw rawError; };
  assert.throws(() => deleteSoundBrief(saved.id, storage), (error) => error.message === STORAGE_ERROR && error !== rawError);
});
