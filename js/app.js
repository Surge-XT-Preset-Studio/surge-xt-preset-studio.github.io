import { CURATED_MODELS, DEFAULT_MODEL_ID, EXAMPLE_BRIEFS, buildPrompt } from "./prompt.js";
import { requestPreset, fetchOpenRouterModels } from "./openrouter.js";
import {
  PresetValidationError,
  extractJsonObject,
  buildPresetXml,
  validatePresetXml,
  safePresetFilename,
  MODULATION_SOURCES,
} from "./preset.js";
import { packSurgeFxp, parseSurgeFxp, formatBytes } from "./fxp.js";
import { SurgePreviewEngine } from "./preview-engine.js";
import { PREVIEW_PATTERNS, getPreviewPattern } from "./preview-patterns.js";
import { buildRepairPrompt, canRepairCandidate, MAX_REPAIR_ATTEMPTS, REPAIR_MODES } from "./repair.js";
import { createLibrary } from "./library.js";

const $ = (selector) => document.querySelector(selector);
const STORAGE_KEY = "surge-preset-studio.preferences.v1";
const OSCILLATOR_NAMES = ["Classic", "Sine", "Wavetable", "S&H Noise", "Audio Input", "FM3", "FM2", "Window", "Modern", "String", "Twist", "Alias"];
const EFFECT_NAMES = ["Off", "Delay", "Reverb 1", "Phaser", "Rotary Speaker", "Distortion", "EQ", "Frequency Shifter", "Conditioner", "Chorus", "Vocoder", "Reverb 2", "Flanger", "Ring Modulator", "Airwindows", "Neuron", "Graphic EQ", "Resonator", "CHOW", "Exciter", "Ensemble", "Combulator", "Nimbus", "Tape", "Treemonster", "Waveshaper", "Mid-Side Tool", "Spring Reverb", "Bonsai"];
const PLAY_MODES = ["Polyphonic", "Mono", "Mono · single trigger", "Mono · fingered glide", "Mono · single + fingered", "Latch"];

function loadPreferences() {
  const defaults = { model: DEFAULT_MODEL_ID, autoPreview: false, apiKey: "", rememberKey: true };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return {
      model: typeof saved?.model === "string" ? saved.model : defaults.model,
      autoPreview: typeof saved?.autoPreview === "boolean" ? saved.autoPreview : defaults.autoPreview,
      apiKey: typeof saved?.apiKey === "string" ? saved.apiKey : defaults.apiKey,
      rememberKey: typeof saved?.rememberKey === "boolean" ? saved.rememberKey : defaults.rememberKey,
    };
  } catch {
    return defaults;
  }
}

const preferences = loadPreferences();
const state = {
  apiKey: preferences.apiKey,
  rememberKey: preferences.rememberKey,
  model: preferences.model,
  autoPreview: preferences.autoPreview,
  current: null,
  generating: false,
  generationController: null,
  repairCandidate: null,
  clearingSettings: false,
  resumeAfterSettings: false,
  previewRequest: 0,
  previewPattern: "chords",
  libraryTab: "briefs",
  saveMode: null,
};

const previewEngine = new SurgePreviewEngine();
const library = createLibrary({
  state,
  showDialog,
  closeDialog,
  toast,
  hideGenerationError,
  showPreset,
  stopPreview: () => previewEngine.stop(),
  downloadFile,
});

function savePreferences() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      model: state.model,
      autoPreview: state.autoPreview,
      rememberKey: state.rememberKey,
      ...(state.rememberKey ? { apiKey: state.apiKey } : {}),
    }));
  } catch {
    // Private browsing/storage policy should never prevent generation.
  }
}

function selectedCategory() {
  return document.querySelector('input[name="category"]:checked')?.value || "Auto";
}

function setSelectedCategory(category) {
  const input = [...document.querySelectorAll('input[name="category"]')].find((item) => item.value === category);
  if (input) input.checked = true;
}

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function showDialog(dialog) {
  if (!dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

function toast(message) {
  const element = document.createElement("div");
  element.className = "toast";
  element.innerHTML = '<svg aria-hidden="true"><use href="#icon-check"/></svg>';
  const text = document.createElement("span");
  text.textContent = message;
  element.appendChild(text);
  $("#toast-region").appendChild(element);
  setTimeout(() => {
    element.classList.add("leaving");
    setTimeout(() => element.remove(), 200);
  }, 3600);
}

function updateCredentialUi() {
  const configured = Boolean(state.apiKey);
  $("#api-key-banner").hidden = configured;
  $("#settings-dot").classList.toggle("configured", configured);
  $("#settings-dot").title = configured ? (state.rememberKey ? "API key saved on this device" : "API key added for this tab") : "API key needed";
  $("#key-reminder").classList.toggle("configured", configured);
  $("#key-reminder").replaceChildren();
  const info = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  info.innerHTML = '<use href="#icon-info"/>';
  $("#key-reminder").appendChild(info);
  const text = document.createElement("span");
  if (configured) {
    text.textContent = state.rememberKey
      ? "OpenRouter key saved in this browser. You can clear it in Settings."
      : "OpenRouter key added for this tab only. It will be cleared when the tab closes.";
  } else {
    text.append("Your OpenRouter key is required. ");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Add it in Settings";
    button.addEventListener("click", () => openSettings());
    text.appendChild(button);
    text.append(".");
  }
  $("#key-reminder").appendChild(text);
  $("#current-model").textContent = state.model;
  updateRepairActions();
}

function updateSettingsStorageNote() {
  $("#settings-save-note").textContent = $("#remember-key-input").checked
    ? "API key and preferences are saved on this device."
    : "API key is kept for this tab only; stored key will be removed.";
  $("#clear-key-button").disabled = !state.apiKey;
}

function clearAllSettings() {
  const confirmed = window.confirm("Clear the saved API key, model, preferences, Saved Sound Briefs, and Saved Presets? Your current preset and description will be kept, but this settings reset cannot be undone.");
  if (!confirmed) return;

  state.clearingSettings = true;
  state.generationController?.abort();
  state.apiKey = "";
  state.model = DEFAULT_MODEL_ID;
  state.autoPreview = false;
  state.rememberKey = true;
  state.repairCandidate = null;
  state.resumeAfterSettings = false;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // In-memory defaults still apply if browser storage is unavailable.
  }
  library.clearSavedItems();
  updateCredentialUi();
  closeDialog($("#settings-dialog"));
  toast("All settings and saved data cleared. Defaults restored.");
}

function openSettings(resumeAfterSave = false) {
  state.resumeAfterSettings = resumeAfterSave;
  $("#api-key-input").value = state.apiKey;
  $("#model-input").value = state.model;
  $("#auto-preview-input").checked = state.autoPreview;
  $("#remember-key-input").checked = state.rememberKey;
  updateSettingsStorageNote();
  showDialog($("#settings-dialog"));
  setTimeout(() => (state.apiKey ? $("#model-input") : $("#api-key-input")).focus(), 50);
}

function populateModelOptions(models = CURATED_MODELS) {
  const datalist = $("#model-options");
  datalist.replaceChildren();
  const seen = new Set();
  for (const model of models) {
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    const option = document.createElement("option");
    option.value = model.id;
    option.label = model.label || model.name || model.id;
    datalist.appendChild(option);
  }
}

async function refreshModels() {
  const button = $("#refresh-models-button");
  button.disabled = true;
  button.classList.add("loading");
  $("#model-help").textContent = "Loading available text models…";
  try {
    const models = await fetchOpenRouterModels({ apiKey: $("#api-key-input").value.trim() });
    populateModelOptions([...CURATED_MODELS, ...models]);
    $("#model-help").textContent = `${models.length} models loaded. Type to search the list or enter a custom ID.`;
  } catch (error) {
    $("#model-help").textContent = error.message;
  } finally {
    button.disabled = false;
    button.classList.remove("loading");
  }
}

function hideGenerationError() {
  $("#generation-error").hidden = true;
}

function updateRepairActions() {
  const candidate = state.repairCandidate;
  const available = canRepairCandidate(candidate);
  $("#repair-actions").hidden = !available;
  if (!available) return;
  const remaining = MAX_REPAIR_ATTEMPTS - candidate.attempts;
  const primary = document.querySelector('[data-repair-mode="repair"] span');
  primary.textContent = candidate.attempts ? `Retry repair with AI` : "Repair with AI";
  $("#repair-model-note").textContent = `${state.model} · ${remaining} repair ${remaining === 1 ? "attempt" : "attempts"} left · validated again`;
  for (const button of document.querySelectorAll("[data-repair-mode]")) button.disabled = state.generating;
}

function showGenerationError(error) {
  const candidate = state.repairCandidate;
  const exhausted = candidate?.attempts >= MAX_REPAIR_ATTEMPTS;
  $("#generation-error-title").textContent = exhausted ? "Repair needs a fresh start" : candidate ? "The preset needs a quick repair" : "That patch didn’t come through";
  $("#generation-error-message").textContent = `${error.message || "Something went wrong. Please try again."}${exhausted ? " Generate a fresh preset or adjust the brief." : ""}`;
  const details = $("#generation-error-details");
  const issues = error instanceof PresetValidationError ? error.issues.filter((issue) => issue !== error.message) : [];
  details.hidden = issues.length === 0;
  details.replaceChildren();
  for (const issue of issues.slice(0, 5)) {
    const item = document.createElement("li");
    item.textContent = issue;
    details.appendChild(item);
  }
  updateRepairActions();
  $("#generation-error").hidden = false;
}

function setGenerationStep(activeStep) {
  const order = ["request", "validate", "package"];
  const activeIndex = order.indexOf(activeStep);
  for (const item of document.querySelectorAll(".progress-steps li")) {
    const index = order.indexOf(item.dataset.step);
    item.classList.toggle("active", index === activeIndex);
    item.classList.toggle("complete", activeIndex === -1 || index < activeIndex);
  }
}

function setGenerating(generating) {
  state.generating = generating;
  $("#generate-button").disabled = generating;
  $("#generate-button").classList.toggle("loading", generating);
  $("#generate-button .button-label").lastChild.textContent = generating ? " Creating preset…" : " Generate preset";
  $("#cancel-button").hidden = !generating;
  $("#generation-progress").hidden = !generating;
  $(".shortcut-hint").style.visibility = generating ? "hidden" : "";
  updateRepairActions();
}

function showPreset(preset) {
  $("#empty-state").hidden = true;
  $("#generated-state").hidden = false;
  $("#preset-status").classList.add("ready");
  $("#preset-status").innerHTML = "<span></span> Ready";
  $("#preset-name").textContent = preset.name;
  $("#preset-category").textContent = preset.category.toUpperCase();
  $("#preset-comment").textContent = preset.comment || "An original Surge XT patch generated from your sound brief.";
  $("#download-size").textContent = formatBytes(preset.fxp.byteLength);
  $("#parameter-edit-count").textContent = `${preset.parameters.length} edits`;
  $("#fact-model").textContent = preset.model;
  $("#parameter-list").replaceChildren();

  const operations = new Map(preset.parameters.map((operation) => [operation.name, operation]));
  const activeOscillators = new Set([1]);
  for (const operation of preset.parameters) {
    const mute = operation.name.match(/^a_mute_o([123])$/);
    if (mute) {
      if (operation.value === 0) activeOscillators.add(Number(mute[1]));
      else activeOscillators.delete(Number(mute[1]));
    }
  }
  const oscillatorText = [...activeOscillators].sort().map((number) => {
    const type = operations.get(`a_osc${number}_type`)?.value ?? 0;
    return `Osc ${number} · ${OSCILLATOR_NAMES[type] || `Type ${type}`}`;
  }).join(", ");
  $("#fact-oscillators").textContent = oscillatorText;
  $("#fact-play-mode").textContent = PLAY_MODES[operations.get("a_polymode")?.value ?? 0] || "Polyphonic";

  const effects = preset.parameters
    .filter((operation) => /^fx(?:[1-9]|1[0-6])_type$/.test(operation.name) && operation.value > 0)
    .map((operation) => EFFECT_NAMES[operation.value] || `Effect ${operation.value}`);
  $("#fact-effects").textContent = effects.length ? [...new Set(effects)].join(", ") : "None · dry signal";

  const routings = preset.parameters.flatMap((operation) => operation.modulations || []);
  const reverseSources = Object.fromEntries(Object.entries(MODULATION_SOURCES).map(([name, id]) => [id, name]));
  const sourceNames = [...new Set(routings.map((routing) => reverseSources[routing.source] || `Source ${routing.source}`))];
  $("#fact-modulation").textContent = routings.length
    ? `${routings.length} routing${routings.length === 1 ? "" : "s"} · ${sourceNames.slice(0, 3).join(", ")}${sourceNames.length > 3 ? "…" : ""}`
    : "No custom routings";

  for (const operation of preset.parameters) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = operation.name;
    const value = document.createElement("span");
    value.textContent = Number.isInteger(operation.value) ? String(operation.value) : operation.value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    if (operation.modulations?.length) {
      const routingCount = document.createElement("span");
      routingCount.className = "routing-count";
      routingCount.textContent = ` +${operation.modulations.length} mod`;
      value.appendChild(routingCount);
    }
    item.append(name, value);
    $("#parameter-list").appendChild(item);
  }

  state.previewPattern = preset.previewPattern;
  if ([...$("#pattern-select").options].some((option) => option.value === preset.previewPattern)) {
    $("#pattern-select").value = preset.previewPattern;
  }
  updatePatternDuration();
  resetPreviewUi();
  drawPresetSignature(preset);
}

function resetPreviewUi() {
  $("#engine-status").className = "engine-status";
  $("#engine-status").innerHTML = "<i></i> DSP standby";
  $("#play-button").classList.remove("playing", "loading");
  $("#play-button").disabled = false;
  $("#play-button").setAttribute("aria-label", "Play preset preview");
  $("#play-button use").setAttribute("href", "#icon-play");
  $("#play-label").textContent = "Play preview";
  $("#preview-current-time").textContent = "0:00";
  $("#preview-progress-bar").style.width = "0%";
  $("#preview-note").textContent = "Uses the actual Surge XT engine. Audio starts after the Wasm preview engine loads.";
}

function hashString(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function drawPresetSignature(preset) {
  const canvas = $("#signature-canvas");
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(600, Math.round(rect.width * ratio));
  canvas.height = Math.max(150, Math.round(rect.height * ratio));
  const context = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const seed = hashString(`${preset.name}:${preset.parameters.map((item) => `${item.name}${item.value}`).join("|")}`);
  $("#signature-number").textContent = String((seed % 999) + 1).padStart(3, "0");
  const random = (offset) => {
    const value = Math.sin(seed * 0.00001 + offset * 91.731) * 43758.5453;
    return value - Math.floor(value);
  };

  context.clearRect(0, 0, width, height);
  context.strokeStyle = "rgba(243,139,191,.045)";
  context.lineWidth = 1;
  for (let x = 0; x < width; x += width / 16) {
    context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke();
  }

  const gradient = context.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, "rgba(243,139,191,.12)");
  gradient.addColorStop(.18, "rgba(243,139,191,.85)");
  gradient.addColorStop(.75, "rgba(243,139,191,.65)");
  gradient.addColorStop(1, "rgba(243,139,191,.08)");
  context.strokeStyle = gradient;
  context.lineWidth = Math.max(1, ratio * 0.85);
  context.beginPath();
  for (let x = 0; x <= width; x += 2) {
    const normalized = x / width;
    const envelope = Math.sin(Math.PI * normalized) ** 0.6;
    const wave = Math.sin(normalized * Math.PI * (10 + seed % 9)) * 0.38
      + Math.sin(normalized * Math.PI * (27 + seed % 13)) * 0.17
      + Math.sin(normalized * Math.PI * 71 + random(2) * 4) * 0.07;
    const y = height / 2 + wave * envelope * height * 0.62;
    if (x === 0) context.moveTo(x, y); else context.lineTo(x, y);
  }
  context.stroke();
}

async function generate({ repairMode = null } = {}) {
  if (state.generating) return;
  state.clearingSettings = false;
  const repairBase = repairMode ? state.repairCandidate : null;
  if (repairMode && !canRepairCandidate(repairBase)) {
    showGenerationError(new Error("This repair option is no longer available. Generate a fresh preset instead."));
    return;
  }
  if (repairMode !== null && !REPAIR_MODES.includes(repairMode)) return;
  if (!repairMode) state.repairCandidate = null;

  hideGenerationError();
  const description = repairBase?.description ?? $("#sound-description").value.trim();
  if (description.length < 12) {
    showGenerationError(new Error("Tell us a little more about the sound—at least a sentence works best."));
    $("#sound-description").focus();
    return;
  }
  if (!state.apiKey || !state.model) {
    openSettings(true);
    return;
  }
  const category = repairBase?.category ?? selectedCategory();
  const character = repairBase?.character ?? $("#character-select").value;

  const controller = new AbortController();
  state.generationController = controller;
  setGenerating(true);
  setGenerationStep("request");
  $("#progress-title").textContent = repairBase ? "Repairing your preset" : "Creating your preset";
  $("#progress-subtitle").textContent = repairBase
    ? `Sending the validator feedback to ${state.model}.`
    : `Asking ${state.model} to design a coherent patch.`;
  let completed = false;
  let response;
  let rawPreset;
  let repairAttempt = repairBase?.attempts ?? 0;

  try {
    const promptOverride = repairBase
      ? buildRepairPrompt({ ...repairBase, mode: repairMode, error: repairBase.error, attempt: repairAttempt + 1 })
      : null;
    response = await requestPreset({
      apiKey: state.apiKey,
      model: state.model,
      description,
      category,
      character,
      signal: controller.signal,
      promptOverride,
      temperature: repairBase ? 0.18 : 0.72,
    });
    if (repairBase) repairAttempt += 1;

    setGenerationStep("validate");
    $("#progress-subtitle").textContent = "Checking the response against Surge’s parameter schema and hard limits.";
    await nextPaint();
    rawPreset = extractJsonObject(response.text);
    const preset = buildPresetXml(rawPreset);

    setGenerationStep("package");
    $("#progress-subtitle").textContent = "Writing and verifying the native Surge XT binary.";
    await nextPaint();
    const fxp = packSurgeFxp(preset.name, preset.xml);
    const parsed = parseSurgeFxp(fxp);
    validatePresetXml(parsed.xml, preset);

    state.previewRequest += 1;
    previewEngine.stop();
    state.current = { ...preset, fxp, model: response.model, usage: response.usage, createdAt: Date.now() };
    state.repairCandidate = null;
    showPreset(state.current);
    setGenerationStep("done");
    completed = true;
  } catch (error) {
    if (response && error instanceof PresetValidationError) {
      state.repairCandidate = {
        description,
        category,
        character,
        responseText: response.text,
        preset: rawPreset ?? null,
        error,
        attempts: repairAttempt,
      };
    } else if (repairBase && !state.clearingSettings) {
      state.repairCandidate = repairBase;
    }
    if (error.code === "cancelled") toast("Generation cancelled. Your previous preset is unchanged.");
    else showGenerationError(error);
  } finally {
    state.generationController = null;
    setGenerating(false);
  }

  if (completed) {
    toast(repairBase ? `“${state.current.name}” was repaired and validated.` : `“${state.current.name}” is ready to audition.`);
    if (state.autoPreview) void playPreview();
  }
}

function formatTime(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(Math.floor(safe % 60)).padStart(2, "0")}`;
}

function updatePatternDuration() {
  const pattern = getPreviewPattern(state.previewPattern);
  const duration = pattern?.duration || 8;
  $("#preview-duration").textContent = formatTime(duration);
}

function showPreviewError(error) {
  $("#play-button").classList.remove("loading", "playing");
  $("#play-button").disabled = false;
  $("#play-label").textContent = "Retry preview";
  $("#engine-status").className = "engine-status error";
  $("#engine-status").innerHTML = "<i></i> Engine unavailable";
  const note = $("#preview-note");
  note.replaceChildren();
  note.append("Preview needs the optional Surge Wasm assets; your preset and FXP download are still ready. ");
  const link = document.createElement("a");
  link.href = "./PREVIEW_SETUP.md";
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = "Setup guide";
  note.appendChild(link);
  note.title = error?.message || "Preview engine unavailable";
  console.warn("Surge preview:", error);
}

async function playPreview() {
  if (!state.current) return;
  if (previewEngine.state === "playing") {
    previewEngine.stop();
    return;
  }
  const requestId = ++state.previewRequest;
  const presetAtStart = state.current;
  $("#play-button").classList.add("loading");
  $("#play-button").disabled = true;
  $("#play-label").textContent = "Loading Surge DSP";
  $("#engine-status").className = "engine-status";
  $("#engine-status").innerHTML = "<i></i> Loading engine";
  $("#preview-note").textContent = "Preparing the actual Surge XT synthesizer and loading your patch…";
  try {
    await previewEngine.loadPatch(presetAtStart.fxp);
    if (requestId !== state.previewRequest || presetAtStart !== state.current) return;
    await previewEngine.play(state.previewPattern);
  } catch (error) {
    if (requestId === state.previewRequest) showPreviewError(error);
  } finally {
    if (requestId === state.previewRequest) {
      $("#play-button").classList.remove("loading");
      $("#play-button").disabled = false;
    }
  }
}

previewEngine.addEventListener("statechange", (event) => {
  const { state: engineState, message } = event.detail || {};
  if (engineState === "playing") {
    $("#play-button").classList.remove("loading");
    $("#play-button").classList.add("playing");
    $("#play-button").disabled = false;
    $("#play-button use").setAttribute("href", "#icon-stop");
    $("#play-button").setAttribute("aria-label", "Stop preset preview");
    $("#play-label").textContent = "Stop preview";
    $("#engine-status").className = "engine-status ready";
    $("#engine-status").innerHTML = "<i></i> Surge DSP live";
    $("#preview-note").textContent = "Playing the generated FXP through Surge XT with sample-indexed MIDI clips.";
  } else if (engineState === "ready") {
    $("#play-button").classList.remove("loading", "playing");
    $("#play-button").disabled = false;
    $("#play-button use").setAttribute("href", "#icon-play");
    $("#play-button").setAttribute("aria-label", "Play preset preview");
    $("#play-label").textContent = "Play preview";
    $("#engine-status").className = "engine-status ready";
    $("#engine-status").innerHTML = "<i></i> Patch loaded";
    $("#preview-note").textContent = "Your patch loaded successfully in the real Surge XT engine. Press play to listen.";
  } else if (engineState === "error") {
    showPreviewError(new Error(message || "The Surge preview engine could not start."));
  }
});

previewEngine.addEventListener("progress", (event) => {
  const currentTime = event.detail?.currentTime || 0;
  const duration = event.detail?.duration || getPreviewPattern(state.previewPattern)?.duration || 8;
  $("#preview-current-time").textContent = formatTime(currentTime);
  $("#preview-progress-bar").style.width = `${Math.min(100, Math.max(0, currentTime / duration * 100))}%`;
});

function downloadFile(content, filename, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildExampleMenu() {
  const menu = $("#example-menu");
  for (const example of EXAMPLE_BRIEFS) {
    const button = document.createElement("button");
    button.type = "button";
    const title = document.createElement("strong");
    title.textContent = example.title;
    const meta = document.createElement("small");
    meta.textContent = `${example.category} · ${example.character}`;
    button.append(title, meta);
    button.addEventListener("click", () => {
      $("#sound-description").value = example.description;
      $("#character-select").value = example.character === "bright" ? "bright" : example.character;
      setSelectedCategory(example.category);
      $("#character-count").textContent = example.description.length;
      menu.hidden = true;
      $("#example-button").setAttribute("aria-expanded", "false");
      hideGenerationError();
      $("#sound-description").focus();
    });
    menu.appendChild(button);
  }
}

// Navigation and dialog controls.
$("#settings-button").addEventListener("click", () => openSettings());
$("#banner-settings-button").addEventListener("click", () => openSettings());
$("#current-model-button").addEventListener("click", () => openSettings());
$("#add-key-button").addEventListener("click", () => openSettings());
$("#about-button").addEventListener("click", () => showDialog($("#about-dialog")));
$("#how-button").addEventListener("click", () => showDialog($("#how-dialog")));
$("#view-prompt-button").addEventListener("click", () => {
  const prompt = buildPrompt({
    description: $("#sound-description").value.trim(),
    category: selectedCategory(),
    character: $("#character-select").value,
  });
  $("#prompt-title").textContent = "Your prompt, packaged";
  $("#system-prompt-preview").textContent = prompt.system;
  $("#user-prompt-preview").textContent = prompt.user;
  showDialog($("#prompt-dialog"));
});
for (const button of document.querySelectorAll("[data-close-dialog]")) {
  button.addEventListener("click", () => closeDialog(button.closest("dialog")));
}

$("#settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const model = $("#model-input").value.trim();
  const apiKey = $("#api-key-input").value.trim();
  if (!model) {
    $("#model-input").focus();
    return;
  }
  if (state.resumeAfterSettings && !apiKey) {
    $("#settings-save-note").textContent = "Add an API key to continue with generation.";
    $("#api-key-input").focus();
    return;
  }
  state.apiKey = apiKey;
  state.rememberKey = $("#remember-key-input").checked;
  state.model = model;
  state.autoPreview = $("#auto-preview-input").checked;
  savePreferences();
  updateCredentialUi();
  closeDialog($("#settings-dialog"));
  const shouldResume = state.resumeAfterSettings;
  state.resumeAfterSettings = false;
  toast(state.rememberKey ? "Settings and API key saved on this device." : "Settings saved. API key kept for this tab only.");
  if (shouldResume) void generate();
});
$("#toggle-key-visibility").addEventListener("click", () => {
  const input = $("#api-key-input");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("#toggle-key-visibility").setAttribute("aria-label", show ? "Hide API key" : "Show API key");
});
$("#refresh-models-button").addEventListener("click", refreshModels);
$("#default-model-button").addEventListener("click", () => {
  $("#model-input").value = DEFAULT_MODEL_ID;
  $("#model-help").textContent = "Claude Sonnet 4.5 selected. Save settings to make it your default.";
});
$("#clear-settings-button").addEventListener("click", clearAllSettings);
$("#remember-key-input").addEventListener("change", updateSettingsStorageNote);
$("#clear-key-button").addEventListener("click", () => {
  state.apiKey = "";
  $("#api-key-input").value = "";
  savePreferences();
  updateCredentialUi();
  updateSettingsStorageNote();
  toast("Saved API key cleared from this browser.");
});

// Brief controls.
$("#sound-description").addEventListener("input", (event) => {
  $("#character-count").textContent = event.target.value.length;
  hideGenerationError();
});
$("#example-button").addEventListener("click", () => {
  const menu = $("#example-menu");
  menu.hidden = !menu.hidden;
  $("#example-button").setAttribute("aria-expanded", String(!menu.hidden));
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".example-wrap")) {
    $("#example-menu").hidden = true;
    $("#example-button").setAttribute("aria-expanded", "false");
  }
});

// Generation and export.
$("#generate-button").addEventListener("click", generate);
for (const button of document.querySelectorAll("[data-repair-mode]")) {
  button.addEventListener("click", () => void generate({ repairMode: button.dataset.repairMode }));
}
$("#view-repair-prompt").addEventListener("click", () => {
  const candidate = state.repairCandidate;
  if (!canRepairCandidate(candidate)) return;
  const prompt = buildRepairPrompt({ ...candidate, mode: "repair", error: candidate.error, attempt: candidate.attempts + 1 });
  $("#prompt-title").textContent = "Your repair prompt, packaged";
  $("#system-prompt-preview").textContent = prompt.system;
  $("#user-prompt-preview").textContent = prompt.user;
  showDialog($("#prompt-dialog"));
});
$("#cancel-button").addEventListener("click", () => state.generationController?.abort());
$("#dismiss-error").addEventListener("click", hideGenerationError);
$("#download-button").addEventListener("click", () => {
  if (!state.current) return;
  downloadFile(state.current.fxp, safePresetFilename(state.current.name), "application/octet-stream");
  toast(`${safePresetFilename(state.current.name)} downloaded. Load it in Surge XT and make it yours.`);
});
$("#download-xml-button").addEventListener("click", () => {
  if (!state.current) return;
  const filename = safePresetFilename(state.current.name).replace(/\.fxp$/, ".xml");
  downloadFile(state.current.xml, filename, "application/xml;charset=utf-8");
  toast("Patch XML downloaded for inspection.");
});
$("#start-over-button").addEventListener("click", () => {
  state.previewRequest += 1;
  previewEngine.stop();
  state.current = null;
  state.repairCandidate = null;
  hideGenerationError();
  $("#generated-state").hidden = true;
  $("#empty-state").hidden = false;
  $("#preset-status").classList.remove("ready");
  $("#preset-status").innerHTML = "<span></span> Waiting";
  $("#sound-description").focus();
  $(".composer-panel").scrollIntoView({ behavior: "smooth", block: "center" });
});

// Preview controls.
$("#play-button").addEventListener("click", playPreview);
$("#pattern-select").addEventListener("change", (event) => {
  const wasPlaying = previewEngine.state === "playing";
  state.previewRequest += 1;
  state.previewPattern = event.target.value;
  previewEngine.stop();
  $("#preview-current-time").textContent = "0:00";
  $("#preview-progress-bar").style.width = "0%";
  updatePatternDuration();
  if (wasPlaying) void playPreview();
});

window.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void generate();
  } else if (event.key === "Escape" && state.generating && !document.querySelector("dialog[open]")) {
    state.generationController?.abort();
  }
});
window.addEventListener("resize", () => {
  if (state.current) drawPresetSignature(state.current);
});
window.addEventListener("pagehide", () => {
  state.generationController?.abort();
  previewEngine.stop();
});

// Initial render.
populateModelOptions();
buildExampleMenu();
for (const pattern of PREVIEW_PATTERNS) {
  const option = document.createElement("option");
  option.value = pattern.id;
  option.textContent = pattern.name;
  $("#pattern-select").appendChild(option);
}
$("#pattern-select").value = state.previewPattern;
updatePatternDuration();
updateCredentialUi();
