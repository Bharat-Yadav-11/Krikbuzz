import type { BallEvent, DeliveryScore, PredictionBucket, PredictionTarget, Scoreboard } from "@krikbuzz/contracts";
import { predictionBuckets } from "@krikbuzz/contracts";
import { applyDelivery, describeInnings, type InningsTotals } from "./score.js";

export const demoTeams = [
  { name: "Coastal Kings", players: ["Asha Rao", "Mira Singh", "Anya Patel", "Nisha Shah", "Ira Das", "Rhea Kapoor", "Diya Sethi", "Tara Bose", "Sana Roy", "Neha Menon", "Leela Joshi"] },
  { name: "Deccan Strikers", players: ["Kavya Iyer", "Riya Mehta", "Zoya Sen", "Reva Nair", "Sia Verma", "Meera Jain", "Ishita Paul", "Avni Malik", "Naina Reddy", "Ritu Khan", "Maya Sinha"] }
] as const;

export type FixtureState = {
  run: number;
  innings: 1 | 2;
  firstInningsRuns: number | null;
  totals: InningsTotals;
  striker: number;
  nonStriker: number;
  nextBatter: number;
  freeHit: boolean;
  inningsComplete: boolean;
  result: string | null;
};

export const demoIntervalMs = 2_500;

export function newFixture(run: number): FixtureState {
  return { run, innings: 1, firstInningsRuns: null, totals: { runs: 0, wickets: 0, legalBalls: 0 },
    striker: 0, nonStriker: 1, nextBatter: 2, freeHit: false, inningsComplete: false, result: null };
}

export function upcomingOver(previous: FixtureState | undefined, lastBall: BallEvent | undefined): PredictionTarget | null {
  if (!previous) return { run: 1, innings: 1, over: 1 };
  if (previous.result) return { run: previous.run + 1, innings: 1, over: 1 };
  if (previous.inningsComplete) return { run: previous.run, innings: 2, over: 1 };
  if (!lastBall) return { run: previous.run, innings: previous.innings, over: 1 };
  return lastBall.over < 20 ? { run: previous.run, innings: previous.innings, over: lastBall.over + 1 } : null;
}

function roll(seq: number, run: number) {
  let value = (seq ^ Math.imul(run, 0x9e3779b1)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
  return ((value ^ (value >>> 15)) >>> 0) % 100;
}

export function playDelivery(previous: FixtureState, seq: number, time: Date) {
  const state: FixtureState = previous.inningsComplete
    ? { ...newFixture(previous.run), innings: 2, firstInningsRuns: previous.totals.runs }
    : previous;
  const firstTeam = previous.run % 2 === 1 ? demoTeams[0] : demoTeams[1];
  const secondTeam = previous.run % 2 === 1 ? demoTeams[1] : demoTeams[0];
  const [batting, bowling] = state.innings === 1 ? [firstTeam, secondTeam] : [secondTeam, firstTeam];
  const outcome = roll(seq, state.run);
  const delivery: DeliveryScore = { batRuns: 0, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, wicket: false };
  if (outcome < 5) delivery.extras.wides = 1;
  else if (outcome < 7) delivery.extras.noBalls = 1;
  else if (outcome < 9) delivery.extras.legByes = 1;
  else if (outcome < 15) delivery.wicket = !state.freeHit;
  else if (outcome >= 96) delivery.batRuns = 6;
  else if (outcome >= 83) delivery.batRuns = 4;
  else if (outcome >= 80) delivery.batRuns = 3;
  else if (outcome >= 66) delivery.batRuns = 2;
  else if (outcome >= 32) delivery.batRuns = 1;

  const totals = applyDelivery(state.totals, delivery);
  const target = state.firstInningsRuns === null ? null : state.firstInningsRuns + 1;
  const chased = target !== null && totals.runs >= target;
  const inningsComplete = chased || totals.wickets === 10 || totals.legalBalls === 120;
  const result = state.innings === 2 && inningsComplete
    ? chased ? `${batting.name} won by ${10 - totals.wickets} wickets`
      : totals.runs === state.firstInningsRuns ? "Match tied"
      : `${bowling.name} won by ${(state.firstInningsRuns ?? 0) - totals.runs} runs`
    : null;
  const over = Math.floor(state.totals.legalBalls / 6) + 1;
  const ballInOver = state.totals.legalBalls % 6 + 1;
  const legal = totals.legalBalls !== state.totals.legalBalls;
  const score: Scoreboard = { ...describeInnings(totals), run: state.run, innings: state.innings,
    battingTeam: batting.name, bowlingTeam: bowling.name, target, inningsComplete, result };
  const event: BallEvent = { ...delivery, type: "ball", seq, run: state.run, innings: state.innings, over, ballInOver, legal,
    batter: batting.players[state.striker]!, bowler: bowling.players[6 + (over - 1) % 5]!,
    boundary: delivery.batRuns === 4 || delivery.batRuns === 6 ? delivery.batRuns : null, recordedAt: time.toISOString(), score };

  let striker = delivery.wicket && !inningsComplete ? state.nextBatter : state.striker;
  let nonStriker = state.nonStriker;
  if ((delivery.batRuns + delivery.extras.legByes) % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  if (legal && ballInOver === 6) [striker, nonStriker] = [nonStriker, striker];
  return { event, next: { ...state, totals, striker, nonStriker, inningsComplete, result,
    nextBatter: state.nextBatter + Number(delivery.wicket), freeHit: delivery.extras.noBalls > 0 || (!legal && state.freeHit) } };
}

export function awardPrediction(bucket: PredictionBucket, runs: number) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
  const distance = Math.abs(predictionBuckets.indexOf(bucket) - actual);
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
