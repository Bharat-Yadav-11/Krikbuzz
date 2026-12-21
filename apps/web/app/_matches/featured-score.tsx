"use client";

import type { MatchSnapshot } from "@krikbuzz/contracts";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useLiveMatch } from "../matches/[id]/live-client";
import { BallChip, MatchBadge, TeamMark } from "./visuals";

export function FeaturedScore({ initial, origin }: { initial: MatchSnapshot; origin: string }) {
  const { snapshot, connection } = useLiveMatch(initial, origin);
  const { score, match, balls } = snapshot;
  return <article className="surface overflow-hidden" aria-label={match.title}>
    <div className="flex items-center justify-between gap-3 border-b border-divider px-5 py-3.5 sm:px-6">
      <span className="text-xs font-bold text-muted">{match.simulated ? "T20 · Simulated match" : match.title}</span>
      <MatchBadge status={match.status} />
    </div>
    <div className="px-5 pt-4 pb-3 sm:px-6">
      {score ? <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5"><TeamMark compact name={score.battingTeam} /><span className="text-[.9rem] font-extrabold sm:text-base">{score.battingTeam}</span></div>
          <div className="shrink-0 text-right"><strong className="text-lg font-extrabold tracking-[-.04em] tabular-nums sm:text-xl" data-directory-seq={snapshot.head}>{score.runs}/{score.wickets}</strong> <span className="ml-1 text-xs font-semibold text-muted">({score.overs})</span></div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5"><TeamMark compact name={score.bowlingTeam} /><span className="text-[.9rem] font-extrabold sm:text-base">{score.bowlingTeam}</span></div>
          <span className="shrink-0 text-xs font-semibold text-muted">{score.target === null ? "Fielding" : `Scored ${score.target - 1}`}</span>
        </div>
      </div> : <p className="py-3 font-bold">Waiting for the first ball</p>}
      <p className="mt-4 text-sm font-bold text-pitch">{score?.result ?? (score?.target ? `Target ${score.target} runs` : score ? `Innings ${score.innings} · ${score.battingTeam} batting` : match.title)}</p>
      {(connection === "Offline" || connection === "Reconnecting") && <p className="mt-1 text-xs text-muted" role="status">{connection} · showing the last score</p>}
    </div>
    <div className="flex min-h-15 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-divider bg-soft px-5 py-2.5 sm:px-6">
      <div className="flex items-center gap-1.5" aria-label="Latest deliveries">{balls.slice(-4).map((ball) => <BallChip key={ball.seq} ball={ball} />)}</div>
      <Link href={`/matches/${match.id}`} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-extrabold text-pitch hover:underline">Match details <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
  </article>;
}
