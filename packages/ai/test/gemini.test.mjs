import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GeminiContentBlock, GeminiUnavailable, generateJson } from "../dist/gemini.js";

const envKeys = ["GEMINI_API_KEY", "GEMINI_API_ORIGIN", "GEMINI_MODEL", "GEMINI_FALLBACK_MODELS"];
const priorEnv = envKeys.map((key) => process.env[key]);
beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_API_ORIGIN = "https://gemini.example.test";
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_FALLBACK_MODELS;
});
afterEach(() => {
  envKeys.forEach((key, index) => {
    if (priorEnv[index] === undefined) delete process.env[key];
    else process.env[key] = priorEnv[index];
  });
});

const generate = () => generateJson("Test prompt", {}, { type: "object" });
const result = () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"ok":true}' }] } }] });
const modelOf = (url) => url.pathname.split("/").at(-1).split(":")[0];

test("uses the next eligible model and honors both kinds of Gemini retry guidance", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const model = modelOf(url);
    calls.push(model);
    assert.equal(options.headers["x-goog-api-key"], "test-key");
    if (model === "gemini-3.5-flash-lite" && now < 1_150_000) {
      return new Response(null, { status: 429, headers: { "retry-after": "150" } });
    }
    if (model === "gemini-3.6-flash" && now < 1_120_000) {
      return Response.json({ error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "120s" }] } }, { status: 429 });
    }
    return result();
  });

  assert.deepEqual(await generate(), { data: { ok: true }, model: "gemini-3.1-flash-lite" });
  assert.equal((await generate()).model, "gemini-3.1-flash-lite");
  now += 121_000;
  assert.equal((await generate()).model, "gemini-3.6-flash");
  now += 30_000;
  assert.equal((await generate()).model, "gemini-3.5-flash-lite");
  assert.deepEqual(calls, ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash-lite"]);
});

test("stops quickly when all models are cooling down and reports the earliest retry", async (t) => {
  process.env.GEMINI_MODEL = "quota-test-primary";
  process.env.GEMINI_FALLBACK_MODELS = " models/quota-test-primary, quota-test-fallback ";
  t.mock.method(Date, "now", () => 1_000_000);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const model = modelOf(url);
    calls.push(model);
    return new Response(null, { status: model === "quota-test-primary" ? 429 : 503 });
  });

  const unavailable = (error) => error instanceof GeminiUnavailable && error.retryAfterMs === 10_000;
  await assert.rejects(generate(), unavailable);
  await assert.rejects(generate(), unavailable);
  assert.deepEqual(calls, ["quota-test-primary", "quota-test-fallback"]);
});

test("keeps the moderation safety block from the model that handled the message", async (t) => {
  process.env.GEMINI_MODEL = "blocked-test-primary";
  process.env.GEMINI_FALLBACK_MODELS = "blocked-test-fallback,blocked-test-unused";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const model = modelOf(url);
    calls.push(model);
    if (model === "blocked-test-primary") return new Response(null, { status: 429 });
    return Response.json({ promptFeedback: { blockReason: "SAFETY" } });
  });

  await assert.rejects(generate(), (error) => error instanceof GeminiContentBlock && error.model === "blocked-test-fallback");
  assert.deepEqual(calls, ["blocked-test-primary", "blocked-test-fallback"]);
});
