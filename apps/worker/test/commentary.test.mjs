import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { broadcastCall, cloudflareConfig, formatDelivery } from "@krikbuzz/ai";
import { audienceKey } from "@krikbuzz/contracts";
import { demoIntervalMs, newFixture, playDelivery } from "@krikbuzz/cricket";
import { createCommentator } from "../src/commentary.ts";

const keys = ["COMMENTARY_EVERY_BALL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_AI_MODEL",
  "COMMENTARY_VIEWERS_ONLY", "GEMINI_API_KEY", "GEMINI_BALL_COMMENTARY", "GEMINI_API_ORIGIN"];
const saved = keys.map((key) => process.env[key]);
const model = "@cf/ibm-granite/granite-4.0-h-micro";
const ball = (seq = 1) => playDelivery(newFixture(1), seq, new Date()).event;
const viewers = { zcount: async () => 50 };

beforeEach(() => {
  for (const key of keys) delete process.env[key];
  process.env.CLOUDFLARE_ACCOUNT_ID = "example-account";
  process.env.CLOUDFLARE_API_TOKEN = "test-token";
  process.env.GEMINI_API_KEY = "test-gemini";
  process.env.GEMINI_BALL_COMMENTARY = "false";
});
afterEach(() => keys.forEach((key, index) => {
  if (saved[index] === undefined) delete process.env[key];
  else process.env[key] = saved[index];
}));

test("checks the audience once per ball and shares a verified Granite line across fans", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), `https://api.cloudflare.com/client/v4/accounts/example-account/ai/run/${model}`);
    assert.equal(options.headers.Authorization, "Bearer test-token");
    const { messages, max_tokens } = JSON.parse(options.body);
    assert.equal(messages[0].role, "user");
    assert.equal(max_tokens, 18);
    assert.match(messages[0].content, /5-7 words/);
    return Response.json({ success: true, result: {
      choices: [{ message: { content: '"The bowler might fancy a quieter spell!"' }, finish_reason: "stop" }]
    } });
  });
  const zcount = t.mock.fn(async () => 50);
  const comment = createCommentator({ zcount }, "audit");
  const event = ball();
  const result = await comment("demo", event, 1);
  assert.equal(result.model, model);
  assert.equal(result.text, `${broadcastCall(event).lead} The bowler might fancy a quieter spell!`);
  assert.equal(zcount.mock.calls[0].arguments[0], audienceKey("audit", "demo"));
  assert.equal(fetch.mock.callCount(), 1);
});

test("keeps a verified Granite response when the next delivery is already live", async (t) => {
  const slow = ball(25);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    await new Promise((resolve) => setTimeout(resolve, 2_600));
    assert.equal(options.signal.aborted, false);
    return Response.json({ success: true, result: { response: "The skipper could use a quiet moment!" } });
  });
  const line = await createCommentator({ zcount: async () => 1 }, "audit")("demo", slow, 1);
  assert.equal(line.model, model);
  assert.match(line.text, /skipper/);
});

test("a timeout does not spend a second Granite request on the same ball", async (t) => {
  const delivery = ball(35);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new DOMException("Timed out", "TimeoutError");
  });
  const comment = createCommentator(viewers, "audit");
  for (const attempt of [1, 2]) {
    const result = await comment("demo", delivery, attempt);
    assert.equal(result.text, formatDelivery(delivery));
    assert.equal(result.model, null);
    assert.equal(result.retryAfter, undefined);
  }
  assert.equal(fetch.mock.callCount(), 1);
});

test("runs AI for an unwatched delivery only in explicit every-ball evaluation mode", async (t) => {
  process.env.COMMENTARY_EVERY_BALL = "true";
  const idle = { zcount: async () => 0 };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    success: true, result: { response: "The skipper is earning that armband!" }
  }));
  const reaction = await createCommentator(idle, "audit")("demo", ball(44), 1);
  assert.equal(reaction.model, model);
});

test("skips AI with no viewers, unavailable presence, stale work or a reclaimed delivery", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected inference"); });
  const event = ball();
  for (const store of [{ zcount: async () => 0 }, { zcount: async () => { throw new Error("Redis offline"); } }]) {
    const result = await createCommentator(store, "audit")("demo", event, 1);
    assert.equal(result.text, formatDelivery(event));
    assert.equal(result.model, null);
    assert.equal(result.retryAfter, undefined);
  }
  const comment = createCommentator(viewers, "audit");
  assert.equal((await comment("demo", event, 3)).model, null);
  assert.equal((await comment("demo", { ...event, recordedAt: new Date(Date.now() - 4 * demoIntervalMs).toISOString() }, 1)).model, null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("supports viewer-gated commentary, model overrides, and both Cloudflare response formats", async (t) => {
  process.env.COMMENTARY_VIEWERS_ONLY = "false";
  process.env.CLOUDFLARE_AI_MODEL = "@cf/example/alternative";
  const replies = [{ choices: [{ text: "The skipper has plenty to ponder!", finish_reason: "stop" }] },
    { response: "The scoreboard can keep the change." }];
  t.mock.method(globalThis, "fetch", async () => Response.json({ success: true, result: replies.shift() }));
  const idle = createCommentator({ zcount: async () => 0 }, "audit");
  assert.equal((await idle("demo", ball(), 1)).model, null);
  const comment = createCommentator({ zcount: async () => 1 }, "audit");
  for (const seq of [2, 3]) assert.equal((await comment("demo", ball(seq), 1)).model, "@cf/example/alternative");
});

test("falls back without spending Gemini quota for blank, incomplete, repeated or invented reactions", async (t) => {
  const choices = [
    { text: "Give the captain a moment to think!", finish_reason: "stop" },
    { text: " ", finish_reason: "stop" },
    { text: "What a time for a", finish_reason: "length" },
    { text: "Give the captain a moment to think!", finish_reason: "stop" },
    { text: "Quite the clutch catch, wouldn't you say?", finish_reason: "stop" },
    { text: "Classy dismissal, maintaining the rhythm.", finish_reason: "stop" },
    { text: "That makes it 500 runs.", finish_reason: "stop" }
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ success: true, result: { choices: [choices.shift()] } }));
  const comment = createCommentator(viewers, "audit");
  assert.equal((await comment("demo", ball(4), 1)).model, model);
  for (const seq of [5, 6, 7, 8, 9, 10]) {
    const event = ball(seq);
    const result = await comment("demo", event, 1);
    assert.equal(result.text, formatDelivery(event));
    assert.equal(result.retryAfter, undefined);
  }
  assert.equal(fetch.mock.callCount(), 7);
});

test("keeps Gemini-only deployments working and rejects partial Cloudflare setup", async (t) => {
  assert.equal(cloudflareConfig({}), undefined);
  assert.equal(cloudflareConfig({ ...process.env, CLOUDFLARE_AI_MODEL: "granite-4.0-h-micro" }).model, model);
  assert.throws(() => cloudflareConfig({ CLOUDFLARE_ACCOUNT_ID: "example" }), /Set both/);
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.GEMINI_BALL_COMMENTARY;
  process.env.GEMINI_API_ORIGIN = "https://gemini.example.test";
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 400 }));
  const result = await createCommentator(viewers, "audit")("demo", ball(), 1);
  assert.equal(fetch.mock.callCount(), 1);
  assert.ok(result.retryAfter > 0);
});

test("honors a quota cooldown across successive deliveries", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429, headers: { "retry-after": "120" } }));
  const comment = createCommentator(viewers, "audit");
  for (const seq of [8, 9]) assert.equal((await comment("demo", ball(seq), 1)).model, null);
  assert.equal(fetch.mock.callCount(), 1);
});
