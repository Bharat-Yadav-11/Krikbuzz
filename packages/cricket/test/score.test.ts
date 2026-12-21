import { describe, expect, it } from "vitest";

import { applyDelivery, describeInnings } from "../src/index.js";

const empty = { runs: 0, wickets: 0, legalBalls: 0 };
const legalDot = {
  batRuns: 0,
  extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  wicket: false
};

describe("innings scoreboard", () => {
  it("counts wides and no-balls toward runs while keeping legal balls unchanged", () => {
    const wide = applyDelivery(empty, {
      ...legalDot,
      extras: { ...legalDot.extras, wides: 2 }
    });
    const noBall = applyDelivery(wide, {
      ...legalDot,
      batRuns: 4,
      extras: { ...legalDot.extras, noBalls: 1 }
    });

    expect(describeInnings(noBall)).toEqual({
      runs: 7, wickets: 0, legalBalls: 0, overs: "0.0", runRate: null
    });
  });

  it("uses legal balls rather than displayed overs to compute the run rate", () => {
    const next = applyDelivery({ runs: 13, wickets: 0, legalBalls: 13 }, {
      ...legalDot,
      extras: { ...legalDot.extras, byes: 1 },
      wicket: true
    });

    expect(describeInnings(next)).toEqual({
      runs: 14, wickets: 1, legalBalls: 14, overs: "2.2", runRate: 6
    });
  });

  it("rolls over after the sixth legal delivery", () => {
    const next = applyDelivery({ runs: 8, wickets: 0, legalBalls: 5 }, legalDot);
    expect(describeInnings(next).overs).toBe("1.0");
  });

  it("rejects mutually exclusive extras", () => {
    expect(() => applyDelivery(empty, {
      ...legalDot,
      extras: { ...legalDot.extras, wides: 1, noBalls: 1 }
    })).toThrow(RangeError);
  });
});
