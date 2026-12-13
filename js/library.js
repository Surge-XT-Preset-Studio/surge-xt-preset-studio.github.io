import {
  listSoundBriefs,
  saveSoundBrief,
  deleteSoundBrief,
  listSavedPresets,
  saveSavedPreset,
  deleteSavedPreset,
  SAVED_BRIEFS_KEY,
  SAVED_PRESETS_KEY,
} from "./saved-items.js";
import { buildPresetXml, validatePresetXml, safePresetFilename } from "./preset.js";
import { packSurgeFxp, parseSurgeFxp } from "./fxp.js";
import { buildLibraryExport, importLibraryItems, MAX_LIBRARY_FILE_BYTES } from "./library-transfer.js";

function suggestedName(text, fallback) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
  return (words || fallback).slice(0, 60);
}

export function createLibrary({
  state,
  showDialog,
  closeDialog,
  toast,
  hideGenerationError,
  showPreset,
  stopPreview,
  downloadFile,
}) {
  const $ = (selector) => document.querySelector(selector);

  function updateLibraryTabs() {
    const briefs = state.libraryTab === "briefs";
    $("#briefs-tab").setAttribute("aria-selected", String(briefs));
    $("#presets-tab").setAttribute("aria-selected", String(!briefs));
    $("#library-list-briefs").hidden = !briefs;
    $("#library-list-presets").hidden = briefs;
    $("#library-intro").textContent = briefs
      ? "Load a brief to reuse its instrument family and design character, then generate something new."
      : "Load a saved preset to audition it, play it immediately, or download it when you are ready.";
  }

  function itemInfo(item, type) {
    const info = document.createElement("div");
    info.className = "library-item-info";
    const title = document.createElement("h3");
    title.textContent = item.name;
    info.appendChild(title);
    const description = document.createElement("p");
    description.textContent = item.description || (type === "briefs" ? item.brief : item.preset.comment) || "No description";
    info.appendChild(description);
    const meta = document.createElement("span");
    meta.className = "library-item-meta";
    meta.textContent = type === "briefs"
      ? `${item.category} · ${item.character}`
      : `${item.preset.category} · ${item.preset.parameters.length} edits`;
    info.appendChild(meta);
    return info;
  }

  function actionButton(label, className, ariaLabel, onClick, icon) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", ariaLabel);
    if (icon) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("aria-hidden", "true");
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", `#icon-${icon}`);
      svg.appendChild(use);
      button.appendChild(svg);
    }
    button.append(label);
    button.addEventListener("click", onClick);
    return button;
  }

  function renderItems(items, type) {
    const container = type === "briefs" ? $("#library-list-briefs") : $("#library-list-presets");
    container.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "library-empty";
      const title = document.createElement("strong");
      title.textContent = type === "briefs" ? "No saved sound briefs yet" : "No saved presets yet";
      const text = document.createElement("p");
      text.textContent = type === "briefs"
        ? "Use Save brief to keep your description, instrument family, and design character together."
        : "Generate a preset and use the bookmark beside Download to save it here.";
      empty.append(title, text);
      container.appendChild(empty);
      return;
    }

    for (const item of items) {
      const row = document.createElement("article");
      row.className = "library-item";
      row.dataset.id = item.id;
      const loadButton = actionButton("", "library-item-main", `Load ${item.name}`, () => {
        if (type === "briefs") loadSoundBrief(item.id);
        else loadSavedPreset(item.id);
      });
      loadButton.appendChild(itemInfo(item, type));
      row.appendChild(loadButton);
      const actions = document.createElement("div");
      actions.className = "library-item-actions";
      if (type === "presets") {
        actions.appendChild(actionButton("Download", "library-download-button", `Download ${item.name}`, () => downloadSavedPreset(item), "download"));
      }
      actions.appendChild(actionButton("", "library-delete-button", `Delete ${item.name}`, () => {
        if (type === "briefs") deleteSoundBrief(item.id);
        else deleteSavedPreset(item.id);
        renderLibrary();
        toast(`“${item.name}” was deleted from this browser.`);
      }, "trash"));
      row.appendChild(actions);
      container.appendChild(row);
    }
  }

  function renderLibrary() {
    updateLibraryTabs();
    renderItems(listSoundBriefs(), "briefs");
    renderItems(listSavedPresets(), "presets");
  }

  function openLibrary(tab = "briefs") {
    state.libraryTab = tab;
    renderLibrary();
    showDialog($("#library-dialog"));
  }

  function openSaveItem(mode) {
    const briefText = $("#sound-description").value.trim();
    if (mode === "briefs" && briefText.length < 12) {
      toast("Write a sound description before saving this brief.");
      $("#sound-description").focus();
      return;
    }
    if (mode === "presets" && !state.current) {
      toast("Generate a preset before saving it.");
      return;
    }
    state.saveMode = mode;
    const isBrief = mode === "briefs";
    $("#save-item-title").textContent = isBrief ? "Save sound brief" : "Save preset";
    $("#save-item-context").textContent = isBrief
      ? "Save the description, instrument family, and design character together. Reuse them to generate unique sounds later."
      : `Save “${state.current.name}” and all ${state.current.parameters.length} validated edits so you can audition or download it later.`;
    $("#save-item-note").textContent = "Custom names make saved items easy to find.";
    $("#save-item-name").value = isBrief ? suggestedName(briefText, "My sound brief") : state.current.name;
    $("#save-item-description").value = "";
    showDialog($("#save-item-dialog"));
    setTimeout(() => {
      $("#save-item-name").focus();
      $("#save-item-name").select();
    }, 50);
  }

  function saveCurrentItem(event) {
    event.preventDefault();
    const name = $("#save-item-name").value.trim();
    const description = $("#save-item-description").value.trim();
    try {
      if (state.saveMode === "briefs") {
        saveSoundBrief({
          name,
          description,
          brief: $("#sound-description").value.trim(),
          category: document.querySelector('input[name="category"]:checked')?.value || "Auto",
          character: $("#character-select").value,
        });
      } else if (state.saveMode === "presets") {
        const current = state.current;
        saveSavedPreset({
          name,
          description,
          model: current.model,
          preset: {
            name: current.name,
            category: current.category,
            comment: current.comment,
            previewPattern: current.previewPattern,
            parameters: current.parameters,
          },
        });
      } else {
        return;
      }
      closeDialog($("#save-item-dialog"));
      toast(`“${name}” was saved to this browser.`);
    } catch (error) {
      $("#save-item-note").textContent = error.message;
      $("#save-item-name").focus();
    }
  }

  function loadSoundBrief(id) {
    const item = listSoundBriefs().find((candidate) => candidate.id === id);
    if (!item) {
      toast("That saved brief is no longer available.");
      renderLibrary();
      return;
    }
    $("#sound-description").value = item.brief;
    $("#character-count").textContent = item.brief.length;
    const category = [...document.querySelectorAll('input[name="category"]')].find((input) => input.value === item.category);
    if (category) category.checked = true;
    $("#character-select").value = item.character;
    hideGenerationError();
    closeDialog($("#library-dialog"));
    $("#sound-description").focus();
    toast(`Loaded “${item.name}”. Generate something new with these settings.`);
  }

  function downloadSavedPreset(item) {
    try {
      const preset = buildPresetXml(item.preset);
      const fxp = packSurgeFxp(preset.name, preset.xml);
      const parsed = parseSurgeFxp(fxp);
      validatePresetXml(parsed.xml, preset);
      downloadFile(fxp, safePresetFilename(item.name), "application/octet-stream");
      toast(`“${item.name}” was downloaded as an FXP preset.`);
    } catch (error) {
      toast(`Could not download “${item.name}”: ${error.message}`);
    }
  }

  async function loadSavedPreset(id) {
    const item = listSavedPresets().find((candidate) => candidate.id === id);
    if (!item) {
      toast("That saved preset is no longer available.");
      renderLibrary();
      return;
    }
    try {
      const preset = buildPresetXml(item.preset);
      const fxp = packSurgeFxp(preset.name, preset.xml);
      const parsed = parseSurgeFxp(fxp);
      validatePresetXml(parsed.xml, preset);
      state.previewRequest += 1;
      stopPreview();
      state.repairCandidate = null;
      state.current = {
        ...preset,
        fxp,
        model: item.model || "Saved preset",
        usage: null,
        createdAt: item.createdAt,
        savedId: item.id,
        savedName: item.name,
        savedDescription: item.description,
      };
      showPreset(state.current);
      closeDialog($("#library-dialog"));
      toast(`Loaded “${item.name}” from Saved Presets. Use the main Play button to audition it.`);
    } catch (error) {
      toast(`Could not load “${item.name}”: ${error.message}`);
    }
  }

  function downloadLibrary() {
    const exported = buildLibraryExport();
    const date = new Date().toISOString().slice(0, 10);
    downloadFile(JSON.stringify(exported, null, 2), `surge-xt-preset-studio-library-${date}.json`, "application/json;charset=utf-8");
    toast("Saved Sound Briefs and Saved Presets were exported as JSON.");
  }

  async function importLibraryFile(file) {
    if (!file) return;
    if (file.size > MAX_LIBRARY_FILE_BYTES) {
      toast("That library file is too large. Choose a file under 5 MB.");
      return;
    }
    try {
      const payload = JSON.parse(await file.text());
      const result = importLibraryItems(payload);
      renderLibrary();
      const skipped = result.skipped ? ` ${result.skipped} duplicate ${result.skipped === 1 ? "item was" : "items were"} skipped.` : "";
      toast(`Imported ${result.briefsImported} briefs and ${result.presetsImported} presets.${skipped}`);
    } catch (error) {
      toast(`Could not import library: ${error.message}`);
    } finally {
      $("#library-import-input").value = "";
    }
  }

  function clearSavedItems() {
    localStorage.removeItem(SAVED_BRIEFS_KEY);
    localStorage.removeItem(SAVED_PRESETS_KEY);
    if ($("#library-dialog").open) renderLibrary();
  }

  $("#save-brief-button").addEventListener("click", () => openSaveItem("briefs"));
  $("#save-preset-button").addEventListener("click", () => openSaveItem("presets"));
  $("#brief-library-button").addEventListener("click", () => openLibrary("briefs"));
  $("#preset-library-button").addEventListener("click", () => openLibrary("presets"));
  $("#save-item-form").addEventListener("submit", saveCurrentItem);
  $("#export-library-button").addEventListener("click", downloadLibrary);
  $("#import-library-button").addEventListener("click", () => $("#library-import-input").click());
  $("#library-import-input").addEventListener("change", (event) => void importLibraryFile(event.target.files[0]));
  for (const button of document.querySelectorAll("[data-library-tab]")) {
    button.addEventListener("click", () => {
      state.libraryTab = button.dataset.libraryTab;
      renderLibrary();
    });
  }

  return { openLibrary, openSaveItem, renderLibrary, clearSavedItems, loadSoundBrief, loadSavedPreset };
}
