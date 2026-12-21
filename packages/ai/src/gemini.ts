const defaultModel = "gemini-3.5-flash-lite";
const fallbackModels = "gemini-3.6-flash,gemini-3.1-flash-lite";
const blockedReasons = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);
const unavailableStatuses = new Set([404, 429, 500, 502, 503, 504]);
const cooldowns = new Map<string, number>();

export class GeminiContentBlock extends Error {
  constructor(public readonly model: string) {
    super("Gemini blocked content");
  }
}

export class GeminiUnavailable extends Error {
  constructor(public readonly retryAfterMs: number) {
    super("Gemini models are temporarily unavailable");
  }
}

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function configuredModels() {
  const primary = process.env.GEMINI_MODEL?.trim().replace(/^models\//, "") || defaultModel;
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? fallbackModels).split(",");
  return [...new Set([primary, ...fallbacks].map((model) => model.trim().replace(/^models\//, "")).filter(Boolean))].slice(0, 3);
}

async function cooldownFor(response: Response) {
  const retryAfter = response.headers.get("retry-after");
  const headerDelay = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1_000 : Date.parse(retryAfter ?? "") - Date.now();
  let delay = Number.isFinite(headerDelay) ? headerDelay : 0;
  if (response.status === 429) {
    const body = await response.json().catch(() => null) as { error?: { details?: { "@type"?: string; retryDelay?: string }[] } } | null;
    const details = body?.error?.details;
    const retryInfo = Array.isArray(details) ? details.find((detail) => detail?.["@type"] === "type.googleapis.com/google.rpc.RetryInfo") : undefined;
    if (typeof retryInfo?.retryDelay === "string" && /^\d+(?:\.\d+)?s$/.test(retryInfo.retryDelay)) {
      const providerDelay = Number.parseFloat(retryInfo.retryDelay) * 1_000;
      if (Number.isFinite(providerDelay)) delay = Math.max(delay, providerDelay);
    }
    return Math.max(60_000, delay);
  }
  void response.body?.cancel().catch(() => undefined);
  return Math.max(response.status === 404 ? 300_000 : 10_000, delay);
}

async function readResult(response: Response, model: string) {
  const body = await response.json() as {
    promptFeedback?: { blockReason?: string };
    candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  };
  const candidate = body.candidates?.[0];
  if (blockedReasons.has(body.promptFeedback?.blockReason ?? "") || blockedReasons.has(candidate?.finishReason ?? "")) {
    throw new GeminiContentBlock(model);
  }
  const text = candidate?.content?.parts?.filter((part) => !part.thought).map((part) => part.text).join("");
  if (body.promptFeedback?.blockReason || candidate?.finishReason !== "STOP" || !text) throw new Error("Gemini output was unavailable");
  return { data: JSON.parse(text) as unknown, model };
}

export async function generateJson(instruction: string, facts: unknown, schema: object, timeout = 2_000) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Gemini is unavailable");
  const origin = process.env.GEMINI_API_ORIGIN ?? "https://generativelanguage.googleapis.com";
  const models = configuredModels();
  const deadline = performance.now() + timeout;
  for (const model of models) {
    if ((cooldowns.get(model) ?? 0) > Date.now()) continue;
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) break;
    const url = new URL(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, origin);
    const response = await fetch(url, {
      method: "POST", signal: AbortSignal.timeout(remaining),
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ parts: [{ text: JSON.stringify(facts) }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 128,
          ...(model === "gemini-3.6-flash" ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}) } })
    });
    if (response.ok) return readResult(response, model);
    if (!unavailableStatuses.has(response.status)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`Gemini returned ${response.status}`);
    }
    const cooldownMs = await cooldownFor(response);
    const availableAt = Date.now() + cooldownMs;
    cooldowns.set(model, Math.max(cooldowns.get(model) ?? 0, availableAt));
  }
  const nextAvailable = Math.min(...models.map((model) => cooldowns.get(model) ?? 0));
  throw new GeminiUnavailable(Math.max(0, nextAvailable - Date.now()));
}
