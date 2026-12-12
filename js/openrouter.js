import { buildPrompt } from "./prompt.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1";
const REQUEST_TIMEOUT_MS = 120_000;

export class OpenRouterError extends Error {
  constructor(message, { status = 0, code = "request_error", retryable = false, cause } = {}) {
    super(message, { cause });
    this.name = "OpenRouterError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function validateCredentials(apiKey, model) {
  if (typeof apiKey !== "string" || apiKey.trim().length < 12) {
    throw new OpenRouterError("Add your OpenRouter API key in Settings before generating.", { code: "missing_key" });
  }
  if (typeof model !== "string" || !/^[^\s]{3,180}$/.test(model.trim())) {
    throw new OpenRouterError("Enter a valid OpenRouter model ID in Settings.", { code: "missing_model" });
  }
}

function withTimeout(externalSignal, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromOutside = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) abortFromOutside();
  else externalSignal?.addEventListener("abort", abortFromOutside, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort("timeout");
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup() {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", abortFromOutside);
    },
  };
}

async function parseResponse(response) {
  try {
    return await response.json();
  } catch (cause) {
    throw new OpenRouterError("OpenRouter returned an unreadable response. Please try again.", {
      status: response.status,
      code: "invalid_gateway_response",
      retryable: true,
      cause,
    });
  }
}

function readableHttpError(status, apiMessage) {
  if (status === 400) return apiMessage || "The model rejected this request. Check the model ID and try again.";
  if (status === 401 || status === 403) return "OpenRouter rejected this API key. Check it in Settings and try again.";
  if (status === 402) return "This OpenRouter account needs more credits to use the selected model.";
  if (status === 404) return "That model was not found. Choose another model in Settings.";
  if (status === 408) return "The model took too long to respond. Please try again.";
  if (status === 409) return "The model is temporarily unavailable. Try another model or try again.";
  if (status === 413) return "The prompt is too large for this model. Shorten the sound description and try again.";
  if (status === 429) return apiMessage || "OpenRouter's rate limit was reached. Wait a moment, then try again.";
  if (status >= 500) return "The model provider is having trouble. Please try again or choose another model.";
  return apiMessage || `OpenRouter request failed (HTTP ${status}).`;
}

function extractMessageContent(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") return part;
      if (part?.type === "text" && typeof part.text === "string") return part.text;
      return "";
    }).join("");
  }
  return "";
}

export async function requestPreset({
  apiKey,
  model,
  description,
  category = "Auto",
  character = "balanced",
  signal,
  fetchImpl = fetch,
  promptOverride = null,
  temperature = 0.72,
}) {
  validateCredentials(apiKey, model);
  if (typeof description !== "string" || description.trim().length < 12) {
    throw new OpenRouterError("Describe the sound in at least a sentence before generating.", { code: "short_brief" });
  }
  if (description.length > 4000) {
    throw new OpenRouterError("Keep the sound description under 4,000 characters.", { code: "long_brief" });
  }

  const { system, user } = promptOverride || buildPrompt({ description, category, character });
  const timeout = withTimeout(signal);
  try {
    const response = await fetchImpl(`${OPENROUTER_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
        "X-Title": "Surge XT Preset Studio",
        ...(globalThis.location?.protocol.startsWith("http") ? { "HTTP-Referer": globalThis.location.origin } : {}),
      },
      signal: timeout.signal,
      body: JSON.stringify({
        model: model.trim(),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature,
        max_tokens: 8000,
      }),
    });
    const body = await parseResponse(response);
    if (!response.ok) {
      const apiMessage = body?.error?.message;
      throw new OpenRouterError(readableHttpError(response.status, apiMessage), {
        status: response.status,
        code: body?.error?.code || "api_error",
        retryable: response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500,
      });
    }
    const text = extractMessageContent(body);
    if (!text.trim()) {
      throw new OpenRouterError("The model returned an empty response. Please try again.", {
        code: "empty_response",
        retryable: true,
      });
    }
    return {
      text,
      model: body.model || model.trim(),
      usage: body.usage || null,
      finishReason: body.choices?.[0]?.finish_reason || null,
    };
  } catch (error) {
    if (error instanceof OpenRouterError) throw error;
    if (timeout.timedOut()) {
      throw new OpenRouterError("Generation timed out after two minutes. Try again or use a faster model.", {
        code: "timeout",
        retryable: true,
        cause: error,
      });
    }
    if (timeout.signal.aborted || error?.name === "AbortError") {
      throw new OpenRouterError("Generation cancelled.", { code: "cancelled", cause: error });
    }
    throw new OpenRouterError("Could not reach OpenRouter. Check your internet connection and browser privacy settings.", {
      code: "network_error",
      retryable: true,
      cause: error,
    });
  } finally {
    timeout.cleanup();
  }
}

export async function fetchOpenRouterModels({ apiKey, signal, fetchImpl = fetch } = {}) {
  const timeout = withTimeout(signal, 20_000);
  try {
    const response = await fetchImpl(`${OPENROUTER_URL}/models`, {
      headers: {
        ...(apiKey?.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
        "X-Title": "Surge XT Preset Studio",
      },
      signal: timeout.signal,
    });
    const body = await parseResponse(response);
    if (!response.ok || !Array.isArray(body.data)) {
      throw new OpenRouterError("Could not load the OpenRouter model list.", { status: response.status });
    }
    return body.data
      .filter((model) => model?.id && (!model.architecture?.output_modalities || model.architecture.output_modalities.includes("text")))
      .map((model) => ({
        id: model.id,
        name: model.name || model.id,
        contextLength: model.context_length || model.top_provider?.context_length || null,
        promptPrice: model.pricing?.prompt || null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    if (error instanceof OpenRouterError) throw error;
    throw new OpenRouterError("Could not load models. You can still type any OpenRouter model ID.", {
      code: timeout.timedOut() ? "timeout" : "network_error",
      cause: error,
    });
  } finally {
    timeout.cleanup();
  }
}
