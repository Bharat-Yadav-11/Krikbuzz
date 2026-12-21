"use client";

import type { BallEvent, ChatMessage, LeaderboardEntry, MatchComment, MatchSnapshot, RoomEvent } from "@krikbuzz/contracts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { useLiveMatch, useRoom } from "./live-client";
import type { MatchTab } from "./page";
import { AskPanel, ChatPanel, LeaderboardPanel, panelClass, PredictionPanel, ScorecardPanel, type Scorecard } from "./panels";
import { WicketAlerts } from "./wicket-alerts";

const labels: Record<MatchTab, string> = { live: "Live", scorecard: "Scorecard", predictions: "Predictions", leaderboard: "Leaderboard", chat: "Chat", ask: "Ask" };

async function read<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(4_000) });
    return response.ok ? await response.json() as T : undefined;
  } catch { return undefined; }
}

function mergeRecent<T extends { seq: number }>(existing: T[], incoming: T[], size: number) {
  const bySequence = new Map(existing.map((item) => [item.seq, item]));
  for (const item of incoming) bySequence.set(item.seq, item);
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
  return <section className={panelClass}>
    <h2 className="text-2xl font-semibold">Ball by ball</h2>
    {!balls.length ? <p className="mt-3 text-muted">The first delivery will appear here.</p> :
      <ol className="mt-3 divide-y divide-divider">{[...balls].reverse().map((ball) => {
        const comment = bySequence.get(ball.seq);
        return <li key={ball.seq} data-ball-seq={ball.seq} className="grid grid-cols-[3.5rem_1fr] gap-2 py-3 text-sm">
          <span className="font-medium tabular-nums text-pitch" title={`Delivery ${ball.seq}`}>{ball.over - 1}.{ball.ballInOver}</span>
          <div><p className={ball.wicket ? "font-semibold" : ""}>{comment?.text ?? summarizeBall(ball)}</p>
            <p className="mt-0.5 text-xs text-muted">{ball.bowler} to {ball.batter}{comment?.generated ? " · AI commentary" : ""}</p></div>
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
    void read<{ leaderboard: LeaderboardEntry[] }>(`${base}/leaderboard`).then((result) => {
      if (result) setRankings(result.leaderboard);
    });
  }, [base]);

  const roomEvent = useCallback((event: RoomEvent) => {
    if (event.type === "chat") addMessage(event.message);
    else if (event.type === "commentary") setComments((current) => mergeRecent(current, [event.comment], 100));
    else if (event.type === "leaderboard") void read<{ leaderboard: LeaderboardEntry[] }>(`${base}/leaderboard`)
      .then((result) => { if (result) setRankings(result.leaderboard); });
  }, [addMessage, base]);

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
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "live") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  }

  const { score, match } = snapshot;
  const updated = snapshot.balls.at(-1)?.recordedAt;
  return <div className="space-y-5">
    <Link className="text-sm text-pitch underline" href="/">All matches</Link>
    <header className="rounded-2xl bg-pitch p-6 text-white sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">{match.title}</h1>
        <span role="status" className="text-sm text-green-100">{connection}</span>
      </div>
      {match.simulated && <p className="mt-1 text-xs text-green-100">Simulated T20</p>}
      {score ? <div className="mt-6">
        <p className="text-sm text-green-100">Innings {score.innings} · {score.battingTeam} batting</p>
        <p className="mt-1 text-5xl font-bold tabular-nums" data-match-seq={snapshot.head}>{score.runs}/{score.wickets}</p>
        <p className="mt-2 text-sm text-green-100">{score.overs} overs · Run rate {score.runRate === null ? "—" : score.runRate.toFixed(2)}{score.target !== null ? ` · Target ${score.target}` : ""}</p>
        {score.result && <p className="mt-2 font-medium">{score.result}</p>}
      </div> : <p className="mt-5 text-green-100">Waiting for the first ball.</p>}
      {updated && <p className="mt-3 text-xs text-green-100">Last ball <time dateTime={updated}>{updated.slice(11, 19)} UTC</time></p>}
      <WicketAlerts base={base} />
    </header>
    <nav aria-label="Match sections" className="flex flex-wrap gap-2">
      {(Object.entries(labels) as [MatchTab, string][]).map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
        className={`rounded-lg px-3 py-2 text-sm font-medium ${tab === key ? "bg-pitch text-white" : "border border-divider bg-white text-pitch"}`}
        onClick={() => switchTab(key)}>{label}</button>)}
    </nav>
    {tab === "live" && <LiveFeed balls={snapshot.balls} comments={comments} />}
    {tab === "scorecard" && <ScorecardPanel card={card} unavailable={cardUnavailable} />}
    {tab === "predictions" && <PredictionPanel base={base} target={snapshot.predictionTarget} score={score} />}
    {tab === "leaderboard" && <LeaderboardPanel rankings={rankings} />}
    {tab === "chat" && <ChatPanel base={base} messages={chat} onMessage={addMessage} />}
    {tab === "ask" && <AskPanel base={base} />}
  </div>;
}
