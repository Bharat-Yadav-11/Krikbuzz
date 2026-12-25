import { test } from "node:test";
import assert from "node:assert/strict";
import { broadcastCall, cloudflareConfig, commentaryFor, formatDelivery } from "../dist/index.js";

const score = { battingTeam: "Coastal Kings", bowlingTeam: "Deccan Strikers", innings: 1, target: null,
  inningsComplete: false, result: null, legalBalls: 15, runs: 22, wickets: 0 };
const ball = (seq, batRuns = 0, changes = {}) => ({
  seq, run: 1, innings: 1, over: 3, ballInOver: seq - 12, batter: "Asha Rao", bowler: "Kavya Iyer",
  wicket: false, legal: true, boundary: [4, 6].includes(batRuns) ? batRuns : null,
  extras: { wides: 0, noBalls: 0, legByes: 0, byes: 0 }, score, batRuns, ...changes
});

test("calls the bowler's reply to a boundary and keeps streaks within the right over and innings", () => {
  const first = ball(15, 4);
  const second = ball(16, 4);
  assert.match(formatDelivery(second, [first]), /back-to-back fours/i);
  assert.match(formatDelivery(ball(17, 0, { wicket: true }), [first, second]), /reply.*bowls Asha Rao/i);
  for (const earlier of [{ ...first, innings: 2 }, { ...first, run: 2 }, { ...first, over: 2 }, { ...first, seq: 11 }]) {
    assert.doesNotMatch(formatDelivery(second, [earlier]), /back-to-back/i);
  }
  assert.match(formatDelivery(ball(16), [ball(14), ball(15)]), /Three dots in a row/);
  assert.match(formatDelivery(ball(16), [ball(15, 0, { wicket: true })]), /dot to start/);
});

test("counts extras once and leaves out over totals if replay begins partway through an over", () => {
  const wide = ball(13, 0, { legal: false, extras: { wides: 1, noBalls: 0, byes: 0, legByes: 0 } });
  const previous = [ball(12, 1, { over: 2, ballInOver: 6 }), wide,
    ...[4, 4, 1, 2, 1].map((runs, index) => ball(index + 14, runs, { ballInOver: index + 1 }))];
  const last = ball(19, 1, { ballInOver: 6 });
  assert.match(formatDelivery(last, previous), /14 runs from the over/);
  assert.doesNotMatch(formatDelivery(last, previous.slice(2)), /from the over/);
});

test("uses the chase equation until a result arrives, then calls the verified result", () => {
  const chase = { ...score, innings: 2, legalBalls: 119, runs: 165, target: 168 };
  assert.match(formatDelivery(ball(19, 2, { score: chase })), /3 needed off 1 ball\./);
  const result = "Coastal Kings won by 5 wickets";
  const end = formatDelivery(ball(20, 4, { score: { ...chase, result, inningsComplete: true } }));
  assert.ok(end.includes(result));
  assert.doesNotMatch(end, /needed off/);
});

test("sends cricket cues to Granite and rejects unrelated jokes or an invented catch", async (t) => {
  const config = cloudflareConfig({ CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_API_TOKEN: "test" });
  const reactions = ["The scorer might as well put the pen down.", "Toaster barely toasts toast.",
    "A catch the captain will remember!", "A scoreboard full of pizza and popcorn."];
  const prompts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    prompts.push(JSON.parse(options.body).messages[0].content);
    return Response.json({ success: true, result: { response: reactions.shift() } });
  });
  const live = await commentaryFor(ball(16), config, [ball(15)]);
  assert.match(live.text, /Two dots in a row.*scorer/);
  assert.match(prompts[0], /scorer/i);
  assert.doesNotMatch(prompts[0], /toaster|battery|metaphor|Asha Rao|Kavya Iyer/);
  for (const seq of [17, 18, 19]) await assert.rejects(commentaryFor(ball(seq), config), /unsuitable/);
  assert.match(broadcastCall(ball(20, 0, { legal: false, extras: { noBalls: 1 } })).lead, /Free hit/);
});

test("keeps the delivery but rests a recently used scripted joke", () => {
  const wide = { legal: false, extras: { wides: 1, noBalls: 0, byes: 0, legByes: 0 } };
  const first = ball(13, 0, wide);
  const next = ball(16, 0, wide);
  const { lead, reserve } = broadcastCall(next);
  assert.ok(reserve);
  assert.equal(formatDelivery(next, [first, ball(14, 1), ball(15, 1)]), lead);
  assert.equal(formatDelivery(next, [{ ...first, run: 0 }]), lead + " " + reserve);
});

test("rejects umpire accusations and invented shots on leg byes", async (t) => {
  const config = cloudflareConfig({ CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_API_TOKEN: "test" });
  const lines = ["The scoreboard pauses, cricket’s pulse slows.", "The ball dances past the fielders!",
    "The batter clears the rope again!", "The batter rotates the strike easily!",
    "Looks like the umpire has some explaining to do!", "Batter showing serious stroke play today!"];
  t.mock.method(globalThis, "fetch", async () => Response.json({ success: true, result: { response: lines.shift() } }));
  const bye = ball(14, 0, { extras: { noBalls: 0, wides: 0, byes: 0, legByes: 1 } });
  while (lines.length) await assert.rejects(commentaryFor(bye, config), /unsuitable/);
});
