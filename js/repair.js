import { SURGE_SYSTEM_PROMPT } from "./prompt.js";

export const MAX_REPAIR_ATTEMPTS = 3;
export const REPAIR_MODES = Object.freeze(["repair", "remove", "simplify"]);
const MAX_CANDIDATE_CHARACTERS = 120_000;

export function canRepairCandidate(candidate) {
  if (!candidate || candidate.attempts >= MAX_REPAIR_ATTEMPTS) return false;
  const serialized = candidate.preset
    ? JSON.stringify(candidate.preset)
    : candidate.responseText;
  return typeof serialized === "string" && serialized.length > 0 && serialized.length <= MAX_CANDIDATE_CHARACTERS;
}

const STRATEGIES = {
  repair: `Repair every validation error while preserving the valid edits and the original sound-design intent as closely as possible.
- Replace an unknown name only when the intended Surge storage name is unambiguous from the guide; otherwise remove that edit.
- Correct invalid types and bring invalid values into the documented hard limits. Do not merely clamp values blindly when doing so would damage the sound; choose a musically sensible valid value.
- Preserve every valid edit unless it depends on an invalid one.
- Do not add new complexity to compensate for the repair.`,
  remove: `Use a conservative removal strategy.
- Remove every parameter edit implicated by the validation error, and remove any modulations that depend on removed edits.
- Do not rename anything and do not add replacement parameters unless fewer than four edits remain.
- Preserve all other valid edits exactly.
- If fewer than four edits remain, use only these safe basics to reach four: a_osc1_type, a_env1_attack, a_env1_decay, a_env1_sustain, a_env1_release, with values appropriate to the brief and within the hard limits.`,
  simplify: `Discard unnecessary complexity and produce a simpler valid patch that still follows the creative brief.
- Use 12–35 edits, one oscillator unless layering is essential, the amp envelope, sensible mixer levels, and at most one filter, one LFO, and one effect.
- Prefer basic oscillator/filter/envelope parameters over obscure model-specific or effect-specific parameters.
- Remove every invalid edit and do not carry over any questionable values from the previous candidate.
- Keep useful performance expression only when it can be represented with fully understood parameters.`,
};

export function buildRepairPrompt({
  description,
  category = "Auto",
  character = "balanced",
  responseText,
  preset,
  error,
  mode = "repair",
  attempt = 1,
}) {
  if (!REPAIR_MODES.includes(mode)) throw new TypeError(`Unknown repair mode: ${mode}`);
  const candidateText = preset ? JSON.stringify(preset, null, 2) : String(responseText || "");
  if (!candidateText || candidateText.length > MAX_CANDIDATE_CHARACTERS) {
    throw new Error("The invalid response is too large to repair safely. Generate a fresh preset instead.");
  }
  const issues = [...new Set(error?.issues?.length ? error.issues : [error?.message || "Unknown validation error"])];
  const system = `${SURGE_SYSTEM_PROMPT}\n\nVALIDATION-REPAIR MODE\nYou are repairing a previous candidate that failed the host's deterministic validator. Every rule above still applies. Return one complete replacement JSON object, not a diff and not an explanation. The host will validate the entire response again. Do not claim success in prose.`;
  const user = `Repair the invalid Surge XT preset candidate below.\n\nOriginal category hint: ${category}\nOriginal design character: ${character}\nRepair attempt: ${attempt}\n\n<original_creative_brief>\n${String(description || "").trim()}\n</original_creative_brief>\n\n<validator_errors>\n${issues.map((issue, index) => `${index + 1}. ${issue}`).join("\n")}\n</validator_errors>\n\n<repair_strategy>\n${STRATEGIES[mode]}\n</repair_strategy>\n\n<invalid_candidate>\n${candidateText}\n</invalid_candidate>\n\nReturn the complete corrected JSON object now. Check every parameter name, integer/float type, and numeric range against the system guide before responding.`;
  return { system, user };
}
