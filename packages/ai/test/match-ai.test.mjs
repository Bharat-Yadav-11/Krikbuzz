import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { askMatch, commentaryFor } from "../dist/index.js";

const envKeys = ["GEMINI_API_KEY", "GEMINI_API_ORIGIN", "GEMINI_MODEL", "GEMINI_FALLBACK_MODELS"];
const original = envKeys.map((key) => process.env[key]);
beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_API_ORIGIN = "https://gemini.example.test";
  process.env.GEMINI_MODEL = "match-test-model";
  process.env.GEMINI_FALLBACK_MODELS = "";
});
afterEach(() => envKeys.forEach((key, index) => {
  if (original[index] === undefined) delete process.env[key];
  else process.env[key] = original[index];
}));

const score = (innings, battingTeam, bowlingTeam, runs, wickets, overs, runRate, rest = {}) => ({
  run: 2, innings, battingTeam, bowlingTeam, runs, wickets, overs, runRate,
  legalBalls: innings === 1 ? 120 : 37, inningsComplete: innings === 1,
  result: null, target: innings === 2 ? 174 : null, ...rest
});
const deccan = "Deccan Strikers";
const coastal = "Coastal Kings";
const batter = (name, runs, balls, fours, sixes) => ({ name, runs, balls, fours, sixes });
const first = score(1, deccan, coastal, 173, 5, "20.0", 8.65);
const second = score(2, coastal, deccan, 58, 2, "6.1", 9.41);
const context = {
  teams: [{ name: deccan, players: ["Zoya Sen", "Kavya Iyer"] },
    { name: coastal, players: ["Asha Rao", "Leela Joshi"] }],
  scorecard: [
    { score: first, batting: [batter("Zoya Sen", 59, 46, 5, 2)], bowling: [] },
    { score: second, batting: [batter("Asha Rao", 26, 20, 3, 0)],
      bowling: [{ name: "Kavya Iyer", runs: 15, legalBalls: 13, wickets: 2 }] }
  ],
  asOfSeq: 412
};

function mockGemini(t, generate) {
  return t.mock.method(globalThis, "fetch", async (_url, request) => {
    const body = JSON.parse(request.body);
    const input = JSON.parse(body.contents[0].parts[0].text);
    const text = JSON.stringify(generate(input));
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
  });
}

test("retrieves Coastals from innings two and Deccan from innings one from the same snapshot", async (t) => {
  const select = mockGemini(t, ({ question, evidence }) => {
    const expected = question.includes("coastals") ? coastal : deccan;
    assert.ok(evidence.every(({ text }) => text.includes(expected)));
    return { factIds: [evidence.find(({ stat }) => stat === (expected === coastal ? "score" : "team-runs")).id], style: "direct" };
  });
  const away = await askMatch("What is the score of coastals?", context);
  const home = await askMatch("How many runs did Deccan score?", context);
  assert.match(away.answer, /Coastal Kings are 58\/2.*innings 2/);
  assert.match(home.answer, /Deccan Strikers scored 173 runs in innings 1/);
  assert.equal(away.asOfSeq, 412);
  assert.equal(home.innings, 1);
  assert.equal(select.mock.callCount(), 2);
});

test("declines off-roster player queries before Gemini can substitute the leader", async (t) => {
  const select = mockGemini(t, () => ({ factIds: [0], style: "direct" }));
  for (const request of ["What is Virat Kholi's score?", "Virat Kholi score", "How many runs did Virat Kohli score?"]) {
    const result = await askMatch(request, context);
    assert.match(result.answer, /don’t have match data for “Virat (?:Kholi|Kohli)/i);
  }
  const known = await askMatch("Leela Joshi score?", context);
  assert.match(known.answer, /no recorded batting figures for Leela Joshi/i);
  assert.equal(select.mock.callCount(), 0);
});

test("selects the same verified player figures while varying repeated answers", async (t) => {
  mockGemini(t, ({ evidence }) => {
    assert.ok(evidence.every(({ text }) => text.includes("Zoya Sen")));
    return { factIds: [evidence.find(({ stat }) => stat === "batting").id], style: "direct" };
  });
  const answers = await Promise.all(Array.from({ length: 3 }, () => askMatch("How did Zoya Sen bat?", context)));
  assert.equal(new Set(answers.map(({ answer }) => answer)).size, 3);
  assert.ok(answers.every(({ answer }) => /Zoya Sen scored 59 runs from 46 balls/.test(answer)));
});

test("lets Gemini combine evidence across innings for a natural-language recap", async (t) => {
  mockGemini(t, ({ evidence }) => ({
    factIds: evidence.filter(({ stat }) => stat === "score").map(({ id }) => id), style: "conversation"
  }));
  const result = await askMatch("Give me a quick recap of both sides", context);
  assert.match(result.answer, /Deccan Strikers finished on 173\/5.*Coastal Kings are 58\/2/);
  assert.equal(result.innings, undefined);
});

test("falls back to exact figures when Gemini supplies an invalid evidence ID or is unavailable", async (t) => {
  mockGemini(t, () => ({ factIds: [999], style: "direct", invented: "999 runs" }));
  assert.match((await askMatch("Show me the current score", context)).answer, /Coastal Kings are 58\/2/);
  delete process.env.GEMINI_API_KEY;
  assert.match((await askMatch("Deccan score?", context)).answer, /Deccan Strikers finished on 173\/5/);
  assert.match((await askMatch("Who is the top scorer in innings 1?", context)).answer, /Zoya Sen leads with 59 runs/);
  assert.match((await askMatch("How many runs has the batting team scored?", context)).answer, /Coastal Kings have scored 58 runs/);
});

test("uses distinct AI reactions while keeping the same verified delivery outcome", async (t) => {
  const ball = { score: second, batter: "Asha Rao", bowler: "Kavya Iyer", seq: 90, batRuns: 4, boundary: 4, wicket: false,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 } };
  const asides = ["Like a commuter hitting every green light.", "That had the zip of a freshly opened soda."];
  mockGemini(t, ({ sequence }) => ({ aside: asides[sequence - 90] }));
  const firstLine = await commentaryFor(ball);
  const secondLine = await commentaryFor({ ...ball, seq: 91 });
  assert.equal(firstLine.text, `Asha Rao hits four. ${asides[0]}`);
  assert.equal(secondLine.text, `Asha Rao hits four. ${asides[1]}`);
});

test("rejects invented numerical claims in a commentary reaction", async (t) => {
  mockGemini(t, () => ({ aside: "That makes it 500 runs." }));
  await assert.rejects(commentaryFor({
    score: second, batter: "Asha Rao", bowler: "Kavya Iyer", seq: 92, batRuns: 0, boundary: null, wicket: false,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }
  }), /aside was unsuitable/);
});
