import { describe, expect, it } from "vitest";
import { awardPrediction, newFixture, playDelivery, upcomingOver } from "../src/index.js";

describe("simulator", () => {
  it("plays two complete innings and retains the last delivered score", () => {
    let state = newFixture(1);
    const innings = new Set<number>();
    const time = new Date();
    for (let seq = 1; seq < 400 && !state.result; seq++) {
      const { event, next } = playDelivery(state, seq, time);
      expect(event.seq).toBe(seq);
      expect(event.score.legalBalls).toBeLessThanOrEqual(120);
      if (event.innings === state.innings) {
        expect(event.score.legalBalls - state.totals.legalBalls).toBe(Number(event.legal));
        expect(event.score.runs).toBe(state.totals.runs + event.batRuns + Object.values(event.extras).reduce((a, b) => a + b, 0));
      }
      innings.add(event.innings);
      if (next.result) expect(upcomingOver(next, event)).toEqual({ run: 2, innings: 1, over: 1 });
      state = next;
    }
    expect([...innings]).toEqual([1, 2]);
    expect(state.result).toBeTruthy();
    expect(state.firstInningsRuns).not.toBeNull();
  });

  it("awards exact, adjacent, and distant predictions including bucket boundaries", () => {
    expect(awardPrediction("0-5", 5)).toBe(10);
    expect(awardPrediction("6-10", 6)).toBe(10);
    expect(awardPrediction("6-10", 10)).toBe(10);
    expect(awardPrediction("11+", 11)).toBe(10);
    expect(awardPrediction("0-5", 10)).toBe(3);
    expect(awardPrediction("11+", 6)).toBe(3);
    expect(awardPrediction("0-5", 11)).toBe(0);
  });
});
