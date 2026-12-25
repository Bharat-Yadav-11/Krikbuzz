import type { BallEvent, MatchStatus } from "@krikbuzz/contracts";

export function TeamMark({ name, compact = false }: { name: string; compact?: boolean }) {
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const deccan = name === "Deccan Strikers";
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-[.7rem] font-extrabold tracking-tight ${compact ? "size-9 text-xs" : "size-12 text-[.95rem] sm:size-14"} ${deccan ? "bg-[#f9e7d5] text-[#813f1e]" : "bg-[#d9eddd] text-[#18533c]"}`}>
    {initials}
  </span>;
}

export function MatchBadge({ status }: { status: MatchStatus }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[.66rem] font-extrabold tracking-[.06em] uppercase ${status === "live" ? "bg-mint text-pitch" : "bg-paper text-muted"}`}>
    {status === "live" && <span className="size-1.5 rounded-full bg-current" />}
    {status === "live" ? "Live" : status === "complete" ? "Completed" : "Scheduled"}
  </span>;
}

export function BallChip({ ball }: { ball: BallEvent }) {
  const runs = ball.batRuns + ball.extras.byes + ball.extras.legByes;
  const caption = ball.wicket ? "Wicket" : ball.extras.wides ? "Wide" : ball.extras.noBalls ? "No-ball" : ball.boundary ? `${ball.boundary} runs, boundary` : runs === 1 ? "1 run" : `${runs} runs`;
  const name = ball.wicket ? "W" : ball.extras.wides ? "Wd" : ball.extras.noBalls ? "Nb" : String(runs);
  const tone = ball.wicket ? "score-wicket" : ball.boundary === 6 ? "score-six" : ball.boundary === 4 ? "score-four" : "bg-paper text-muted";
  return <span title={caption} className={`inline-grid size-8 shrink-0 place-items-center rounded-full text-[.82rem] font-black tabular-nums ${tone}`}><span aria-hidden="true">{name}</span><span className="sr-only">{caption}</span></span>;
}
