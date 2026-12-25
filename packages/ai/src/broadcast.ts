import type { BallEvent } from "@krikbuzz/contracts";

export function deliveryOutcome(ball: BallEvent) {
  const { extras, batRuns, batter, bowler } = ball;
  if (ball.wicket) return `${bowler} bowls ${batter}`;
  if (extras.wides) return extras.wides === 1 ? "Wide" : `${extras.wides} wides`;
  if (extras.noBalls) return batRuns ? `No-ball and ${batRuns} off the bat` : "No-ball";
  if (extras.legByes) return extras.legByes === 1 ? "A leg bye" : `${extras.legByes} leg byes`;
  if (extras.byes) return extras.byes === 1 ? "A bye" : `${extras.byes} byes`;
  if (ball.boundary === 4) return `${batter} hits four`;
  if (ball.boundary === 6) return `${batter} hits six`;
  if (!batRuns) return "Dot ball";
  if (batRuns === 1) return `${batter} picks up a single`;
  if (batRuns === 2) return `${batter} comes back for two`;
  return `${batter} takes ${batRuns} runs`;
}

function sameOver(ball: BallEvent, earlier: BallEvent) {
  return earlier.run === ball.run && earlier.innings === ball.innings && earlier.over === ball.over;
}

function overRuns(ball: BallEvent) {
  return ball.batRuns + Object.values(ball.extras).reduce((sum, extra) => sum + extra, 0);
}

export function broadcastCall(ball: BallEvent, previous: readonly BallEvent[] = []) {
  const { score, bowler, batter, extras } = ball;
  const outcome = deliveryOutcome(ball);
  const line = (cue: string, lead = `${outcome}.`, reserve = "") => ({ lead, cue, reserve });
  if (score.result) return line("the final verdict", `${outcome}. ${score.result}.`);
  if (score.inningsComplete) {
    return line("the chase ahead", `${outcome}. ${score.battingTeam} finish on ${score.runs}/${score.wickets}.`);
  }

  const last = previous.at(-1);
  const consecutive = last && last.seq === ball.seq - 1 && sameOver(ball, last);
  if (ball.wicket) {
    const wicket = `Bowled! ${bowler} gets ${batter}.`;
    return consecutive && last.boundary
      ? line("the bowler having the last laugh", `What a reply! ${bowler} bowls ${batter} straight after the boundary.`)
      : line("the stumps having the last word", wicket, "The stumps have the last word.");
  }
  if (extras.noBalls) return line("the bowler gifting a free hit", `${outcome}. Free hit coming up!`, "That is a generous invitation.");
  if (extras.wides) return line("making the bowler try again", `${outcome}. ${bowler} has to bowl that again.`, "No getting away with a short over today.");
  if (extras.legByes || extras.byes) return line("the bat getting no credit", `${outcome}. It all counts for ${score.battingTeam}.`, "The bat can sit out the applause.");

  const left = 120 - score.legalBalls;
  if (score.target != null && (left <= 12 || score.target - score.runs <= 12)) {
    const needed = score.target - score.runs;
    return line("the tension of the chase", `${outcome}. ${needed} needed off ${left} ${left === 1 ? "ball" : "balls"}.`);
  }

  if (ball.boundary && consecutive && last.boundary) {
    const pair = last.boundary === ball.boundary ? (ball.boundary === 4 ? "fours" : "sixes") : "boundaries";
    return line("the bowler needing a breather", `${outcome} — back-to-back ${pair}!`, "Anyone fancy a spell from this end?");
  }
  if (!ball.batRuns && consecutive && last.wicket) {
    return line("the bowler keeping the new batter quiet", `A dot to start for ${batter}. ${bowler} keeps the pressure on.`);
  }
  if (!ball.batRuns && consecutive && !last.wicket && !overRuns(last) && ball.ballInOver !== 6) {
    let dots = 1;
    for (let i = previous.length - 1; i >= 0; i--) {
      const earlier = previous[i]!;
      if (earlier.seq !== ball.seq - dots || !sameOver(ball, earlier) || earlier.wicket || overRuns(earlier)) break;
      dots++;
    }
    const dotCount = ["", "", "Two", "Three", "Four", "Five"] as const;
    return line("the scorer waiting for work", `${dotCount[dots] ?? dots} dots in a row from ${bowler}.`, "The scorer can put the pen down.");
  }
  if (ball.ballInOver === 6 && ball.legal) {
    const over = previous.filter((event) => sameOver(ball, event));
    const complete = over.length < previous.length || over[0]?.seq === 1;
    if (complete && over[0]?.ballInOver === 1 && over[0].seq === ball.seq - over.length) {
      const total = over.reduce((sum, event) => sum + overRuns(event), overRuns(ball));
      return line(total >= 10 ? "the bowler being glad the over is done" : "the end of the over",
        `${outcome}. ${total} ${total === 1 ? "run" : "runs"} from the over.`);
    }
  }
  if (ball.boundary === 6) return line("the fielders needing taller arms", `Six for ${batter}!`, "Where do you put a fielder for that, on the roof?");
  if (ball.boundary === 4) return line("the boundary rope getting a workout", `${outcome}.`,
    ball.seq % 3 === 0 ? "Can the skipper put a fielder beyond the rope?" : "");
  if (!ball.batRuns) return line("the scoreboard taking a breather", `Nothing there for ${batter}. Dot ball.`);
  if (ball.batRuns === 1 && ball.ballInOver === 6 && ball.legal) {
    return line("the batter keeping the strike", `A single off the last ball. ${batter} keeps the strike.`);
  }
  if (ball.batRuns === 1 && consecutive && last.batRuns === 1 && last.legal) {
    return line("the partners sharing the strike", `${batter} returns the favour. Another single.`);
  }
  if (ball.batRuns === 1) return line("passing the strike to the partner", `${outcome}.`,
    ball.seq % 4 === 0 ? "Your turn to face the music, partner." : "");
  return line("the hard work between the wickets", `${outcome}.`, ball.batRuns === 2 && ball.seq % 3 === 0 ? "Who needs a gym with all that running?" : "");
}

export function formatDelivery(ball: BallEvent, previous: readonly BallEvent[] = []) {
  const { lead, reserve } = broadcastCall(ball, previous);
  if (!reserve) return lead;
  // Avoid repeating a scripted punchline in the same stretch of play.
  for (const earlier of previous) {
    if (earlier.run === ball.run && earlier.innings === ball.innings && broadcastCall(earlier).reserve === reserve) return lead;
  }
  return lead + " " + reserve;
}
