import type { BallEvent } from "@krikbuzz/contracts";

export function toScorecard(balls: BallEvent[]) {
  return ([1, 2] as const).flatMap((innings) => {
    const deliveries = balls.filter((ball) => ball.innings === innings);
    const last = deliveries.at(-1);
    if (!last) return [];
    const batting = new Map<string, { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }>();
    const bowling = new Map<string, { name: string; legalBalls: number; runs: number; wickets: number }>();
    for (const ball of deliveries) {
      const batter = batting.get(ball.batter) ?? { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
      batter.runs += ball.batRuns;
      batter.balls += Number(ball.extras.wides === 0 && ball.extras.noBalls === 0);
      batter.fours += Number(ball.boundary === 4);
      batter.sixes += Number(ball.boundary === 6);
      batter.out ||= ball.wicket;
      batting.set(ball.batter, batter);
      const bowler = bowling.get(ball.bowler) ?? { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0 };
      bowler.legalBalls += Number(ball.legal);
      bowler.runs += ball.batRuns + ball.extras.wides + ball.extras.noBalls;
      bowler.wickets += Number(ball.wicket);
      bowling.set(ball.bowler, bowler);
    }
    return [{ score: last.score, batting: [...batting.values()], bowling: [...bowling.values()] }];
  });
}
