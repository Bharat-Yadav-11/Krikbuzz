"use client";

import type { BallEvent, MatchSnapshot } from "@krikbuzz/contracts";
import { Activity, ArrowUpRight, Play } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fanRequest, getSessionUser, loadAccount, subscribeToSession } from "../../../_auth/client";
import { BallChip, TeamMark } from "../../../_matches/visuals";
import { useLiveMatch } from "../../../matches/[id]/live-client";

function DeliveryControls({ matchId }: { matchId: string }) {
  const user = useSyncExternalStore(subscribeToSession, getSessionUser, () => null);
  const [access, setAccess] = useState<"checking" | "ready" | "unavailable">("checking");
  const [accessAttempt, setAccessAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestKey = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadAccount().then(
      () => { if (active) setAccess("ready"); },
      () => { if (active) setAccess("unavailable"); }
    );
    return () => { active = false; };
  }, [accessAttempt]);

  async function append() {
    if (pending || user?.role !== "admin") return;
    requestKey.current ??= crypto.randomUUID();
    setPending(true);
    setMessage("");
    setError("");
    try {
      const response = await fanRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: "POST", headers: { "Idempotency-Key": requestKey.current }
      });
      if (response.status === 403) throw new Error("Administrator access is required.");
      if (!response.ok) throw new Error("The delivery couldn’t be confirmed. Try again shortly.");
      const { ball } = await response.json() as { ball: BallEvent };
      requestKey.current = null;
      setMessage(`Delivery #${ball.seq} added. ${ball.score.battingTeam} are ${ball.score.runs}/${ball.score.wickets}.`);
    } catch (problem) {
      setError(problem instanceof Error && problem.name === "Error" ? problem.message : "The delivery couldn’t be confirmed. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  return (
    <aside className="surface min-w-0 self-start overflow-hidden lg:col-start-2 lg:row-span-2 lg:row-start-1" aria-labelledby="delivery-controls">
      <div className="p-5 sm:p-6">
        <span className="grid size-11 place-items-center rounded-xl bg-mint text-pitch">
          <Play size={19} aria-hidden="true" />
        </span>
        <h2 id="delivery-controls" className="mt-4 text-xl font-extrabold tracking-tight">Manual delivery</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">Play one extra ball now. It counts toward the score and appears in the live feed for everyone watching.</p>
        <div className="mt-5" aria-busy={pending}>
          {access === "checking" && <p role="status" className="text-sm text-muted">Checking admin access…</p>}
          {access === "unavailable" && (
            <div className="space-y-3">
              <p role="alert" className="text-sm text-danger">Couldn’t check admin access.</p>
              <button type="button" className="action-secondary w-full" onClick={() => {
                setAccess("checking");
                setAccessAttempt((attempt) => attempt + 1);
              }}>Try again</button>
            </div>
          )}
          {access === "ready" && user?.role === "admin" && (
            <>
              <button type="button" className="action-primary w-full" onClick={append} disabled={pending}>
                <Play size={16} aria-hidden="true" />{pending ? "Adding delivery…" : "Add delivery"}
              </button>
              {message && <p role="status" className="mt-3 rounded-xl bg-mint px-3.5 py-3 text-sm font-semibold text-pitch">{message}</p>}
              {error && <p role="alert" className="mt-3 rounded-xl bg-danger-bg px-3.5 py-3 text-sm font-semibold text-danger">{error}</p>}
            </>
          )}
          {access === "ready" && user && user.role !== "admin" && (
            <p className="rounded-xl bg-soft px-3.5 py-3 text-sm font-semibold text-muted">An admin account is required to add a delivery.</p>
          )}
          {access === "ready" && !user && (
            <Link className="action-secondary w-full" href="/login">Sign in as admin</Link>
          )}
        </div>
      </div>
      <div className="border-t border-divider bg-soft px-5 py-5 sm:px-6">
        <h3 className="text-sm font-extrabold">How the demo runs</h3>
        <dl className="mt-3 space-y-3 text-sm leading-relaxed">
          <div>
            <dt className="font-bold text-ink">Automatic play</dt>
            <dd className="text-muted">The worker plays a ball about every 2.5 seconds. Adding a ball keeps that schedule.</dd>
          </div>
          <div>
            <dt className="font-bold text-ink">Next game</dt>
            <dd className="text-muted">After a result, the same teams start a fresh game and swap who bats first.</dd>
          </div>
        </dl>
      </div>
    </aside>
  );
}

export function Simulate({ initial, socketOrigin }: { initial: MatchSnapshot; socketOrigin: string }) {
  const { snapshot, connection } = useLiveMatch(initial, socketOrigin);
  const { match, score } = snapshot;
  const live = connection === "Live connection";
  const recent = snapshot.balls.slice(-5).reverse();

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
        <h1 className="text-3xl font-extrabold tracking-[-.055em] sm:text-4xl">Match simulator</h1>
        <Link className="action-secondary" href={`/matches/${match.id}`}>
          View live match <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-6">
        <section className="score-grid relative isolate min-w-0 overflow-hidden rounded-[1.2rem] p-5 text-white sm:p-7 lg:col-start-1 lg:row-start-1" aria-labelledby="simulator-score">
          <Image src="/cricket-night.webp" alt="" fill loading="eager" sizes="(max-width: 1023px) 100vw, 760px" className="hero-image -z-20" />
          <div className="absolute inset-0 -z-10 bg-linear-to-br from-[#082a1e]/98 via-[#0d3829]/95 to-[#0a2c20]/75" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="simulator-score" className="text-sm font-extrabold text-[#e6f4dd]">Simulated T20</h2>
            <span role="status" className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-black/20 px-2.5 py-1 text-xs font-bold">
              <span aria-hidden="true" className={`size-1.5 rounded-full ${live ? "bg-lime" : "bg-[#ffcf88]"}`} />
              {connection}
            </span>
          </div>

          {score ? (
            <>
              <div className="mt-6 grid gap-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] sm:items-end">
                <div className="flex items-center gap-3">
                  <TeamMark name={score.battingTeam} />
                  <div>
                    <p className="text-sm font-bold sm:text-base">{score.battingTeam}</p>
                    <p className="mt-1 text-4xl leading-none font-extrabold tracking-[-.06em] tabular-nums sm:text-5xl">
                      {score.runs}/{score.wickets}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 sm:justify-self-end">
                  <TeamMark name={score.bowlingTeam} compact />
                  <div>
                    <p className="text-sm font-bold">{score.bowlingTeam}</p>
                    <p className="text-xs font-semibold text-[#c5e0cd]">{score.target === null ? "Fielding" : `First innings · ${score.target - 1} runs`}</p>
                  </div>
                </div>
              </div>
              <div className="mt-5 border-t border-white/20 pt-4">
                <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
                  <div><dt className="text-xs font-semibold text-[#c5e0cd]">Game</dt><dd className="mt-1 text-sm font-extrabold">Run {score.run}</dd></div>
                  <div><dt className="text-xs font-semibold text-[#c5e0cd]">Innings</dt><dd className="mt-1 text-sm font-extrabold tabular-nums">{score.innings} of 2</dd></div>
                  <div><dt className="text-xs font-semibold text-[#c5e0cd]">Overs</dt><dd className="mt-1 text-sm font-extrabold tabular-nums">{score.overs} / 20</dd></div>
                  <div><dt className="text-xs font-semibold text-[#c5e0cd]">Run rate</dt><dd className="mt-1 text-sm font-extrabold tabular-nums">{score.runRate === null ? "—" : score.runRate.toFixed(2)}</dd></div>
                </dl>
                {score.result && <p className="mt-4 text-sm font-extrabold text-lime">{score.result}</p>}
                {!score.result && score.target !== null && (
                  <p className="mt-4 text-sm font-extrabold text-lime">Target {score.target} · {score.target - score.runs} needed from {120 - score.legalBalls} balls</p>
                )}
              </div>
            </>
          ) : (
            <div className="mt-6">
              <p className="text-2xl font-extrabold">{match.title}</p>
              <p className="mt-2 text-sm text-[#c5e0cd]">Waiting for the first delivery.</p>
            </div>
          )}
        </section>

        <DeliveryControls matchId={match.id} />
        <section className="surface min-w-0 overflow-hidden lg:col-start-1 lg:row-start-2" aria-labelledby="simulator-deliveries">
          <div className="flex items-center gap-2.5 border-b border-divider px-5 py-4 sm:px-6">
            <Activity size={18} className="text-pitch" aria-hidden="true" />
            <h2 id="simulator-deliveries" className="text-lg font-extrabold tracking-tight">Recent deliveries</h2>
          </div>
          {recent.length ? (
            <ol className="divide-y divide-divider">
              {recent.map((ball) => (
                <li key={ball.seq} className="flex items-center gap-3 px-5 py-3 first:bg-soft sm:px-6">
                  <BallChip ball={ball} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold">{ball.bowler} to {ball.batter}</p>
                    <p className="mt-0.5 text-xs font-semibold text-muted">Delivery #{ball.seq} · over {ball.over}, ball {ball.ballInOver}</p>
                  </div>
                  <span className="text-sm font-extrabold tabular-nums" aria-label={`${ball.score.runs} runs for ${ball.score.wickets} wickets after delivery`}>
                    {ball.score.runs}/{ball.score.wickets}
                  </span>
                </li>
              ))}
            </ol>
          ) : <p className="px-5 py-4 text-sm text-muted sm:px-6">New deliveries will appear here as the match starts.</p>}
        </section>
      </div>
    </div>
  );
}
