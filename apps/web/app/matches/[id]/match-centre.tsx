"use client";

import type { BallEvent, ChatMessage, LeaderboardEntry, MatchComment, MatchSnapshot, RoomEvent } from "@krikbuzz/contracts";
import { Activity, ArrowLeft, ArrowRight, BarChart3, Bell, ClipboardList, MessageCircle, Radio, Sparkles, Target } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { BallChip, TeamMark } from "../../_matches/visuals";
import { useLiveMatch, useRoom } from "./live-client";
import type { MatchTab } from "./page";
import { AskPanel, ChatPanel, LeaderboardPanel, panelClass, PredictionPanel, ScorecardPanel, type Scorecard } from "./panels";
import { WicketAlerts } from "./wicket-alerts";

const tabs = {
  live: { label: "Live", Icon: Radio }, scorecard: { label: "Scorecard", compact: "Score", Icon: ClipboardList },
  predictions: { label: "Predictions", compact: "Predict", Icon: Target }, leaderboard: { label: "Leaderboard", compact: "Ranks", Icon: BarChart3 },
  chat: { label: "Chat", Icon: MessageCircle }, ask: { label: "Ask", Icon: Sparkles }
} satisfies Record<MatchTab, { label: string; compact?: string; Icon: typeof Radio }>;

async function read<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(4_000) });
    return response.ok ? await response.json() as T : undefined;
  } catch { return undefined; }
}

function mergeRecent<T extends { seq: number }>(existing: T[], incoming: T[], size: number) {
  const bySequence = new Map(existing.map((item) => [item.seq, item]));
  for (const item of incoming) {
    const current = bySequence.get(item.seq);
    if (current && "generated" in current && current.generated && "generated" in item && !item.generated) continue;
    bySequence.set(item.seq, item);
  }
  return [...bySequence.values()].sort((a, b) => a.seq - b.seq).slice(-size);
}

function summarizeBall(ball: BallEvent) {
  if (ball.wicket) return `${ball.batter} bowled by ${ball.bowler}`;
  const { wides, noBalls, byes, legByes } = ball.extras;
  if (wides) return "Wide";
  if (noBalls) return "No-ball";
  if (byes || legByes) return `${byes || legByes} ${byes ? "bye" : "leg bye"}${(byes || legByes) === 1 ? "" : "s"}`;
  if (ball.boundary === 4) return `${ball.batter} hits four`;
  if (ball.boundary === 6) return `${ball.batter} hits six`;
  if (!ball.batRuns) return "Dot ball";
  return `${ball.batter} takes ${ball.batRuns} ${ball.batRuns === 1 ? "run" : "runs"}`;
}

function LiveFeed({ balls, comments }: { balls: BallEvent[]; comments: MatchComment[] }) {
  const bySequence = new Map(comments.map((comment) => [comment.seq, comment]));
  return <section className="surface overflow-hidden">
    <div className="flex items-center gap-2.5 border-b border-divider px-5 py-4 sm:px-6"><Activity size={20} className="text-pitch" aria-hidden="true" /><h2 className="text-xl font-extrabold tracking-[-.04em]">Ball by ball</h2></div>
    {!balls.length ? <p className="px-5 py-4 text-sm text-muted">The first delivery will appear here.</p> :
      <ol className="divide-y divide-divider" aria-label="Recent deliveries">{[...balls].reverse().map((ball) => {
        const comment = bySequence.get(ball.seq);
        return <li key={ball.seq} data-ball-seq={ball.seq} className="grid grid-cols-[2.2rem_2rem_minmax(0,1fr)] items-start gap-2.5 px-5 py-3.5 text-sm first:bg-soft sm:grid-cols-[2.75rem_2rem_minmax(0,1fr)] sm:gap-3 sm:px-6">
          <span className="pt-1.5 text-xs font-extrabold tabular-nums text-muted" title={`Delivery ${ball.seq}`}>{ball.over - 1}.{ball.ballInOver}</span>
          <BallChip ball={ball} />
          <div className="pt-0.5"><p className={ball.wicket ? "font-extrabold" : "font-bold"}>{comment?.text ?? summarizeBall(ball)}</p>
            <p className="mt-1 text-xs leading-relaxed font-semibold text-muted">{ball.bowler} to {ball.batter}{comment?.generated ? " · AI commentary" : " · Match commentary"}</p></div>
        </li>;
      })}</ol>}
  </section>;
}

export function MatchCentre({ initial, socketOrigin, initialTab }: { initial: MatchSnapshot; socketOrigin: string; initialTab: MatchTab }) {
  const { snapshot, connection } = useLiveMatch(initial, socketOrigin);
  const [tab, setTab] = useState(initialTab);
  const [comments, setComments] = useState<MatchComment[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [rankings, setRankings] = useState<LeaderboardEntry[]>([]);
  const [card, setCard] = useState<Scorecard | null>(null);
  const [cardUnavailable, setCardUnavailable] = useState(false);
  const base = `/api/matches/${encodeURIComponent(initial.match.id)}`;

  const addMessage = useCallback((message: ChatMessage) => setChat((current) => mergeRecent(current, [message], 100)), []);
  const loadRoom = useCallback(() => {
    void read<{ comments: MatchComment[] }>(`${base}/commentary`).then((result) => {
      if (result) setComments((current) => mergeRecent(current, result.comments, 100));
    });
    void read<{ messages: ChatMessage[] }>(`${base}/chat`).then((result) => {
      if (result) setChat((current) => mergeRecent(current, result.messages, 100));
    });
    if (tab === "leaderboard") void read<{ leaderboard: LeaderboardEntry[] }>(`${base}/leaderboard`).then((result) => {
      if (result) setRankings(result.leaderboard);
    });
  }, [base, tab]);

  const roomEvent = useCallback((event: RoomEvent) => {
    if (event.type === "chat") addMessage(event.message);
    else if (event.type === "commentary") setComments((current) => mergeRecent(current, [event.comment], 100));
    else if (tab === "leaderboard" && event.type === "leaderboard") void read<{ leaderboard: LeaderboardEntry[] }>(`${base}/leaderboard`)
      .then((result) => { if (result) setRankings(result.leaderboard); });
  }, [addMessage, base, tab]);

  useRoom(initial.match.id, socketOrigin, roomEvent, loadRoom);

  useEffect(() => {
    const timer = setInterval(loadRoom, 12_000);
    return () => clearInterval(timer);
  }, [loadRoom]);

  useEffect(() => {
    if (tab !== "scorecard") return;
    let active = true;
    function load() {
      void read<Scorecard>(`${base}/scorecard`).then((result) => {
        if (!active) return;
        setCardUnavailable(!result);
        if (result) setCard(result);
      });
    }
    load();
    const timer = setInterval(load, 8_000);
    return () => { active = false; clearInterval(timer); };
  }, [base, tab, snapshot.score?.run]);

  function switchTab(next: MatchTab) {
    if (tab === next) return;
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "live") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.pushState(null, "", url);
  }

  useEffect(() => {
    function restoreTab() {
      const next = new URL(window.location.href).searchParams.get("tab");
      setTab((Object.keys(tabs) as MatchTab[]).find((key) => key === next) ?? "live");
    }
    window.addEventListener("popstate", restoreTab);
    return () => window.removeEventListener("popstate", restoreTab);
  }, []);

  const { score, match } = snapshot;
  const updated = snapshot.balls.at(-1)?.recordedAt;
  return <div className="space-y-4 sm:space-y-5 lg:space-y-6">
    <Link className="inline-flex min-h-8 items-center gap-2 text-sm font-bold text-pitch hover:underline" href="/#matches"><ArrowLeft size={16} aria-hidden="true" /> All matches</Link>
    <header className="score-grid overflow-hidden rounded-[1.4rem] text-white">
      <div className="px-5 pt-5 pb-6 sm:px-8 sm:pt-7 sm:pb-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="text-[1.15rem] font-extrabold tracking-[-.035em] text-[#e2f0e7] sm:text-xl">{match.title}</h1>
          <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-black/15 px-3 py-1.5 text-xs font-bold text-[#ecf5ed]"><span className={`size-1.5 rounded-full ${connection === "Live connection" ? "bg-lime" : "bg-[#ffcf88]"}`} />{connection}</span>
        </div>
        {match.simulated && <p className="mt-1 text-xs font-semibold text-[#b7d6c3]">Simulated T20</p>}
        {score ? <div className="mt-6 grid gap-5 sm:mt-7 sm:grid-cols-2 sm:items-center sm:gap-8">
          <div className="flex items-center gap-3 sm:gap-4">
            <TeamMark name={score.battingTeam} />
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-[#e5f3e9] sm:text-base">{score.battingTeam}</p>
              <p className="mt-1 text-[clamp(2.65rem,7vw,4rem)] leading-none font-extrabold tracking-[-.075em] tabular-nums" data-match-seq={snapshot.head}>{score.runs}/{score.wickets} <span className="ml-1 align-middle text-sm tracking-normal text-[#c5e0cd]">({score.overs})</span></p>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-white/15 pt-4 sm:gap-4 sm:border-t-0 sm:border-l sm:py-2 sm:pl-8">
            <TeamMark name={score.bowlingTeam} />
            <div className="min-w-0"><p className="text-sm font-extrabold text-[#e5f3e9] sm:text-base">{score.bowlingTeam}</p>
              <p className="mt-1 text-sm font-medium text-[#c5e0cd]">{score.target === null ? "Fielding" : `${score.target - 1} runs in the first innings`}</p></div>
          </div>
        </div> : <p className="mt-6 text-lg font-bold text-[#e5f3e9]">Waiting for the first ball.</p>}
      </div>
      {score && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-white/15 bg-black/15 px-5 py-3.5 sm:px-8">
        <p className="text-sm font-extrabold text-lime">{score.result ?? (score.target === null ? `Innings ${score.innings} · ${score.battingTeam} batting` : `${score.battingTeam} need ${Math.max(0, score.target - score.runs)} runs from ${120 - score.legalBalls} balls`)}</p>
        <p className="text-xs font-bold text-[#e0ede3]">Run rate <span className="ml-1 text-white tabular-nums">{score.runRate === null ? "—" : score.runRate.toFixed(2)}</span></p>
      </div>}
    </header>
    <nav aria-label="Match sections" className="surface grid grid-cols-6 gap-0.5 p-1 sm:gap-1 sm:p-1.5">
      {(Object.keys(tabs) as MatchTab[]).map((key) => {
        const item = tabs[key];
        const { label, Icon } = item;
        return <button key={key} type="button" aria-label={label} aria-pressed={tab === key}
          className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl text-[.675rem] font-extrabold transition-colors min-[370px]:text-xs sm:gap-1.5 sm:text-sm lg:min-h-12 lg:flex-row lg:gap-2 ${tab === key ? "bg-pitch text-surface shadow-sm" : "text-muted hover:bg-mint hover:text-pitch"}`}
          onClick={() => switchTab(key)}>
            <Icon size={18} strokeWidth={tab === key ? 2.5 : 2} aria-hidden="true" />
            {"compact" in item ? <><span className="sm:hidden">{item.compact}</span><span className="hidden sm:inline">{label}</span></> : label}
          </button>;
      })}
    </nav>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] lg:gap-7">
      <div className="min-w-0">
        {tab === "live" && <LiveFeed balls={snapshot.balls} comments={comments} />}
        {tab === "scorecard" && <ScorecardPanel card={card} unavailable={cardUnavailable} />}
        {tab === "predictions" && <PredictionPanel base={base} target={snapshot.predictionTarget} score={score} />}
        {tab === "leaderboard" && <LeaderboardPanel base={base} rankings={rankings} />}
        {tab === "chat" && <ChatPanel base={base} messages={chat} onMessage={addMessage} />}
        {tab === "ask" && <AskPanel base={base} />}
      </div>
      <aside aria-label="Match updates" className="space-y-4">
        <section className={panelClass}>
          <h2 className="text-lg font-extrabold tracking-[-.035em]">Recent deliveries</h2>
          {snapshot.balls.length ? <div className="mt-3 flex flex-wrap items-center gap-1.5">{snapshot.balls.slice(-6).map((ball) => <BallChip key={ball.seq} ball={ball} />)}</div> : <p className="mt-2 text-sm text-muted">Waiting for play.</p>}
          {updated && <p className="mt-3 text-xs font-semibold text-muted">Last ball at <time dateTime={updated}>{updated.slice(11, 19)} UTC</time></p>}
        </section>
        {tab !== "predictions" && <section className={`${panelClass} bg-soft!`}>
          <Target className="mb-2.5 text-pitch" size={21} aria-hidden="true" />
          <h2 className="text-lg font-extrabold tracking-[-.035em]">Next-over prediction</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{snapshot.predictionTarget ? `Innings ${snapshot.predictionTarget.innings}, over ${snapshot.predictionTarget.over} is open.` : "The next prediction opens when the next over is known."}</p>
          {snapshot.predictionTarget && <button className="action-secondary mt-4" type="button" onClick={() => switchTab("predictions")}>Make a prediction <ArrowRight size={15} aria-hidden="true" /></button>}
        </section>}
        <section className={panelClass}>
          <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-[-.035em]"><Bell className="text-pitch" size={18} aria-hidden="true" /> Wicket alerts</h2>
          <WicketAlerts base={base} />
        </section>
      </aside>
    </div>
  </div>;
}
