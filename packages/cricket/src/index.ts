const legalBallsPerOver = 6;

export type InningsTotals = {
  runs: number;
  wickets: number;
  legalBalls: number;
};

export type DeliveryScore = {
  batRuns: number;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  wicket: boolean;
};

export function applyDelivery(totals: InningsTotals, delivery: DeliveryScore): InningsTotals {
  const { batRuns, extras, wicket } = delivery;
  const { wides, noBalls, byes, legByes } = extras;

  if ([batRuns, wides, noBalls, byes, legByes].some((count) =>
    !Number.isSafeInteger(count) || count < 0
  )) {
    throw new RangeError("Delivery runs must be nonnegative integers");
  }

  if (
    noBalls > 1 ||
    (wides > 0 && (noBalls + batRuns + byes + legByes > 0)) ||
    (byes > 0 && legByes > 0) ||
    (batRuns > 0 && byes + legByes > 0)
  ) {
    throw new RangeError("Conflicting sources of delivery runs");
  }

  return {
    runs: totals.runs + batRuns + wides + noBalls + byes + legByes,
    wickets: totals.wickets + Number(wicket),
    legalBalls: totals.legalBalls + Number(wides === 0 && noBalls === 0)
  };
}

export function describeInnings(totals: InningsTotals) {
  const completedOvers = Math.floor(totals.legalBalls / legalBallsPerOver);
  const ballsThisOver = totals.legalBalls % legalBallsPerOver;

  return {
    ...totals,
    overs: `${completedOvers}.${ballsThisOver}`,
    runRate: totals.legalBalls === 0
      ? null
      : totals.runs * legalBallsPerOver / totals.legalBalls
  };
}
