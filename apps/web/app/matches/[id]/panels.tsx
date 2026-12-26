"use client";

import type { ChatMessage, InningsSummary, LeaderboardEntry, PredictionBucket, PredictionTarget, Scoreboard } from "@krikbuzz/contracts";
import { containsProfanity, predictionBuckets } from "@krikbuzz/contracts";
import { ChevronRight, Mic, SendHorizontal, Sparkles, Trophy, MessageCircle, Target, Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { fanRequest, getSessionUser, subscribeToSession } from "../../_auth/client";

export const panelClass = "surface min-w-0 p-4 sm:p-6";
const inputClass = "min-h-11 text-base rounded-xl border border-divider bg-soft px-3 py-2.5 text-ink";
const buttonClass = "action-primary";
const panelHeading = "text-[1.35rem] leading-tight font-extrabold tracking-[-.045em] sm:text-2xl";

function showError(error: unknown) { return error instanceof Error ? error.message : "Try again shortly."; }

async function post(path: string, body: object, extraHeaders?: Record<string, string>) {
  const response = await fanRequest(path, { method: "POST", headers: { "Content-Type": "application/json", ...extraHeaders }, body: JSON.stringify(body) });
  if (path.endsWith("/chat") && response.status === 503) {
    throw new Error("Message checks are temporarily unavailable. Nothing was posted. Please try again shortly.");
  }
  const payload = await response.json();
  if (!response.ok) {
    const detail: Record<string, string> = {
      PREDICTION_LOCKED: "This over has already started or is no longer open.",
      ALREADY_PREDICTED: "You’ve already picked a bucket for this over.",
      MESSAGE_REJECTED: "Please remove abusive language or profanity before sending.",
      RATE_LIMITED: "Too many requests. Wait a few seconds and try again."
    };
    throw new Error(detail[payload.error] ?? "This action couldn’t be completed. Try again shortly.");
  }
  return payload;
}

function ActionError({ message, base, tab }: { message: string; base: string; tab: string }) {
  const next = `${base.slice("/api".length)}?tab=${tab}`;
  return message ? <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2.5 text-sm font-semibold text-danger">{message}{message.startsWith("Sign in") &&
    <> <Link className="font-extrabold underline" href={`/login?next=${encodeURIComponent(next)}`}>Go to sign in</Link></>}</p> : null;
}

export function PredictionPanel({ base, target, score }: { base: string; target: PredictionTarget | null; score: Scoreboard | null }) {
  const [selection, setSelection] = useState<PredictionBucket | "">("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const user = useSyncExternalStore(subscribeToSession, getSessionUser, () => null);
  const run = target?.run ?? score?.run ?? 1;
  const over = target?.over;
  const innings = target?.innings;

  async function predict(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !selection || pending) return;
    setError(""); setMessage(""); setPending(true);
    try {
      await post(`${base}/predictions`, { innings: target.innings, over: target.over, bucket: selection }, { "X-Match-Run": String(target.run) });
      setMessage(`Prediction saved for innings ${target.innings}, over ${target.over}.`);
    } catch (problem) { setError(showError(problem)); }
    finally { setPending(false); }
  }

  return <section className={panelClass}>
    <h2 className={`${panelHeading} flex items-center gap-2.5`}><Target size={21} className="shrink-0 text-pitch" aria-hidden="true" /> Predict the next over</h2>
    {target ? <form onSubmit={predict} className="mt-4 space-y-4">
      <fieldset className="grid min-w-0 grid-cols-3 gap-2 sm:gap-3" disabled={pending}>
        <legend className="mb-3 text-sm font-semibold text-muted">Innings {target.innings} · Over {target.over} · Total runs</legend>
        {predictionBuckets.map((bucket) => <label key={bucket} className="relative flex min-h-20 min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border border-divider bg-soft text-lg font-black tabular-nums transition-colors hover:border-pitch has-checked:border-pitch has-checked:bg-mint has-checked:text-pitch has-checked:ring-1 has-checked:ring-pitch has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-pitch sm:text-xl">
          <input className="peer absolute inset-0 size-full cursor-pointer opacity-0" name="bucket" type="radio" value={bucket} checked={selection === bucket} onChange={() => setSelection(bucket)} />
          <Check size={15} strokeWidth={3} className="absolute right-1.5 top-1.5 hidden peer-checked:block" aria-hidden="true" />
          <span>{bucket}</span><span aria-hidden="true" className="text-xs font-semibold text-muted">runs</span>
        </label>)}
      </fieldset>
      <p className="text-xs font-semibold text-muted">Exact +10 pts · Next range +3 pts · Miss 0 pts</p>
      <button className={`${buttonClass} w-full sm:w-auto`} disabled={pending || !selection}>{pending ? "Saving…" : "Submit prediction"}</button>
      {message && <p role="status" className="text-sm text-pitch">{message}</p>}
      <ActionError message={error} base={base} tab="predictions" />
    </form> : <p className="mt-3 text-muted">Predictions open when the next over is known.</p>}
    {user && <PredictionHistory key={user.id} personal path={`${base}/predictions?scope=all`} revision={`${run}-${innings}-${over}-${message}`} />}
  </section>;
}

type PickResult = {
  run: number; innings: number; over: number; bucket: PredictionBucket;
  points: number | null; runs: number; status: string;
};

function PredictionHistory({ path, revision, personal = false }: { path: string; revision: string | LeaderboardEntry; personal?: boolean }) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ predictions: PickResult[]; more: boolean }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const url = path + (path.includes("?") ? "&" : "?") + "offset=" + offset;
      const response = await (personal ? fanRequest(url) : fetch(url, { cache: "no-store", signal: controller.signal }));
      if (controller.signal.aborted || (personal && response.status === 401)) return;
      if (!response.ok) throw new Error("History unavailable");
      const value = await response.json();
      if (!controller.signal.aborted) {
        setFailed(false);
        setPage(value);
      }
    }
    async function refresh() {
      try { await load(); }
      catch { if (!controller.signal.aborted) setFailed(true); }
      if (personal && !controller.signal.aborted) timer = setTimeout(refresh, 6_000);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, offset, revision, personal]);

  if (failed) return <p role="alert" className="py-3 text-sm">Couldn’t load predictions. Please try again.</p>;
  if (!page) return personal ? null : <p role="status" className="py-3 text-sm">Loading predictions…</p>;
  if (!page.predictions.length && !offset) return null;
  return <div className="mt-4 text-sm">
    {personal && <h3 className="border-t border-divider pt-4 font-extrabold">Your predictions</h3>}
    <ul className="divide-y divide-divider">
      {page.predictions.map((pick) => <li key={`${pick.run}-${pick.innings}-${pick.over}`} className="flex items-center justify-between gap-2 py-3">
        <div><p className="font-bold">Game {pick.run} · Innings {pick.innings} · Over {pick.over}</p>
          <p className="mt-1 text-muted">Picked {pick.bucket} runs{pick.points !== null && ` · Actual ${pick.runs}`}</p></div>
        <strong className={`shrink-0 rounded-lg px-2 py-1.5 text-xs font-extrabold tabular-nums ${pick.points ? "bg-mint text-pitch" : "bg-soft text-muted"}`}>{pick.points === null ? (pick.status === "void" ? "Void" : "Pending") : `+${pick.points} pts`}</strong>
      </li>)}
    </ul>
    {(offset > 0 || page.more) && <div className="flex justify-between py-2 font-bold">
      <button disabled={!offset} className="disabled:opacity-40" onClick={() => { setPage(undefined); setOffset(offset - 20); }}>Newer</button>
      <button disabled={!page.more} className="disabled:opacity-40" onClick={() => { setPage(undefined); setOffset(offset + 20); }}>Older</button>
    </div>}
  </div>;
}

const rankTone = ["bg-amber-100 text-amber-950", "bg-slate-200 text-slate-800", "bg-orange-100 text-orange-900"];

export function LeaderboardPanel({ base, rankings }: { base: string; rankings: LeaderboardEntry[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <section className={panelClass}>
    <h2 className={`${panelHeading} flex items-center gap-2.5`}><Trophy size={21} className="shrink-0 text-pitch" aria-hidden="true" /> All-time top 10</h2>
    {rankings.length ? <ol className="mt-4 divide-y divide-divider">
      {rankings.map((entry) => {
        const open = expanded === entry.userId;
        return <li key={entry.userId}>
          <button className="flex w-full items-center gap-2.5 rounded-xl px-2 py-3.5 text-left font-bold transition-colors hover:bg-soft aria-expanded:bg-mint" aria-expanded={open}
            onClick={() => setExpanded(open ? null : entry.userId)}>
            <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-black tabular-nums ${rankTone[entry.rank - 1] ?? "bg-soft text-muted"}`}>{entry.rank}</span>
            <span className="min-w-0 flex-1 break-words">{entry.name}</span>
            <span className="shrink-0 font-black tabular-nums text-pitch">{entry.points} pts</span>
            <ChevronRight size={17} aria-hidden="true" className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
          </button>
          {open && <div className="rounded-xl bg-soft px-4 py-2">
            <p className="text-xs font-bold text-muted">10 exact · 3 adjacent · 0 missed</p>
            <PredictionHistory path={`${base}/leaderboard/${entry.userId}`} revision={entry} />
          </div>}
        </li>;
      })}
    </ol> : <p className="mt-4 rounded-xl border border-dashed border-divider bg-soft p-5 text-center text-sm text-muted">Scores appear here after predictions are settled.</p>}
  </section>;
}

export function ChatPanel({ base, messages, onMessage }: { base: string; messages: ChatMessage[]; onMessage: (message: ChatMessage) => void }) {
  const draftKey = useRef<string | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !text.trim()) return;
    if (containsProfanity(text)) {
      setError("Please remove abusive language or profanity before sending.");
      return;
    }
    setPending(true); setError("");
    try {
      draftKey.current ??= crypto.randomUUID();
      const { message } = await post(`${base}/chat`, { text }, { "Idempotency-Key": draftKey.current });
      draftKey.current = null;
      onMessage(message);
      setText("");
    } catch (problem) {
      const disconnected = problem instanceof TypeError || (problem instanceof Error && problem.name === "TimeoutError");
      setError(disconnected ? "Couldn’t confirm delivery. Check your connection and try again shortly." : showError(problem));
    } finally { setPending(false); }
  }

  return <section className={panelClass}>
    <h2 className={`${panelHeading} flex items-center gap-2.5`}><MessageCircle size={21} className="shrink-0 text-pitch" aria-hidden="true" /> Fan chat</h2>
    {messages.length ? <ol className="mt-4 max-h-80 overflow-y-auto overscroll-contain divide-y divide-divider" aria-label="Recent chat messages">
      {messages.map((message) => <li key={message.seq} className="flex min-w-0 gap-3 py-3 text-sm"><span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-mint text-xs font-extrabold text-pitch">{message.name.slice(0, 1).toUpperCase()}</span><div className="min-w-0 break-words"><strong>{message.name}</strong><p className="mt-1 leading-relaxed">{message.text}</p></div></li>)}
    </ol> : <p className="mt-4 rounded-xl border border-dashed border-divider bg-soft p-5 text-center text-sm text-muted">Start the conversation about this match.</p>}
    <form onSubmit={submit} className="mt-4 space-y-3">
      <label htmlFor="chat-message" className="block text-sm font-medium">Your message</label>
      <div className="flex gap-2"><input id="chat-message" placeholder="Share a reaction…" maxLength={400} className={`${inputClass} min-w-0 flex-1`}
        value={text} onChange={(event) => { draftKey.current = null; setText(event.target.value); setError(""); }} disabled={pending} required />
        <button className={buttonClass} disabled={pending || !text.trim()}>{pending ? "Checking…" : <>Send <SendHorizontal size={15} aria-hidden="true" /></>}</button></div>
      <ActionError message={error} base={base} tab="chat" />
    </form>
  </section>;
}

type RecognitionResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type BrowserRecognition = {
  lang: string; onresult: ((result: RecognitionResult) => void) | null; onend: (() => void) | null;
  onerror: (() => void) | null; start: () => void;
};

export function AskPanel({ base }: { base: string }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [listening, setListening] = useState(false);

  const recognition = () => {
    const browser = window as Window & { SpeechRecognition?: new () => BrowserRecognition; webkitSpeechRecognition?: new () => BrowserRecognition };
    return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  };

  function speak() {
    const Recognition = recognition();
    if (!Recognition) { setError("This browser doesn’t support voice input. You can type your question."); return; }
    const speech = new Recognition();
    speech.lang = "en-IN";
    speech.onresult = ({ results }) => setQuestion((results[0]?.[0]?.transcript ?? "").slice(0, 300));
    speech.onend = () => setListening(false);
    speech.onerror = () => { setListening(false); setError("Voice input was unavailable. You can type your question."); };
    try { setListening(true); speech.start(); } catch { setListening(false); }
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || pending) return;
    setError(""); setAnswer(""); setPending(true);
    try { setAnswer((await post(`${base}/ask`, { question })).answer); }
    catch (problem) { setError(showError(problem)); }
    finally { setPending(false); }
  }

  return <section className={panelClass}>
    <h2 className={`${panelHeading} flex items-center gap-2.5`}><Sparkles size={21} className="text-pitch" aria-hidden="true" /> Ask the Match</h2>
    <div className="mt-3 flex flex-wrap gap-2">
      {["Who is the top scorer?", "What is the current run rate?"].map((example) => <button type="button" key={example}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-divider bg-soft px-3 py-2 text-xs font-bold text-pitch transition-colors hover:bg-mint" onClick={() => setQuestion(example)}>{example} <ChevronRight size={13} aria-hidden="true" /></button>)}
    </div>
    <form onSubmit={ask} className="mt-4 space-y-3">
      <label htmlFor="match-question" className="block text-sm font-medium">Your question</label>
      <input id="match-question" placeholder="Ask about this match…" className={`${inputClass} w-full`} value={question} maxLength={300} required
        onChange={(event) => setQuestion(event.target.value)} />
      <div className="flex flex-wrap gap-2"><button className={`${buttonClass} min-w-20 flex-1 sm:flex-none`} disabled={pending || !question.trim()}>{pending ? "Checking match data…" : "Ask"}</button>
        <button type="button" onClick={speak} disabled={listening} className="action-secondary"><Mic size={16} aria-hidden="true" />
          {listening ? "Listening…" : "Use voice"}</button></div>
      <ActionError message={error} base={base} tab="ask" />
    </form>
    {answer && <p role="status" className="mt-4 break-words rounded-xl bg-mint p-4 font-semibold leading-relaxed text-pitch">{answer}</p>}
  </section>;
}

type Batting = { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean };
type Bowling = { name: string; legalBalls: number; runs: number; wickets: number };
export type Scorecard = { run: number; innings: { score: Scoreboard; batting: Batting[]; bowling: Bowling[] }[]; summaries: InningsSummary[] };

function ScoreStat({ value, tone }: { value: number; tone: "score-four" | "score-six" | "score-wicket" }) {
  return <span className={`score-stat ${value ? tone : "text-muted"}`}>{value}</span>;
}

export function ScorecardPanel({ card, unavailable }: { card: Scorecard | null; unavailable: boolean }) {
  return <section className={panelClass}>
    <h2 className={panelHeading}>Scorecard</h2>
    {unavailable && <p role="status" className="mt-3 text-muted">The scorecard couldn’t be refreshed. Retrying shortly.</p>}
    {!card ? (!unavailable && <p role="status" className="mt-3 text-muted">Loading scorecard…</p>) : !card.innings.length ? <p className="mt-3 text-muted">The first innings hasn’t started.</p> :
      <div className="mt-4 space-y-6">{card.innings.map(({ score, batting, bowling }) => <section key={score.innings}>
        <h3 className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-mint px-3.5 py-3 text-pitch">
          <span className="text-base font-extrabold tracking-tight sm:text-lg">{score.battingTeam}</span>
          <span className="text-lg font-black tabular-nums">{score.runs}/{score.wickets} <span className="text-xs font-bold">({score.overs} ov)</span></span>
        </h3>
        <div className="mt-3 overflow-x-auto rounded-xl border border-divider"><table className="panel-table text-left">
          <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col" className="metric"><span className="score-stat score-four">4s</span></th><th scope="col" className="metric"><span className="score-stat score-six">6s</span></th></tr></thead>
          <tbody>{batting.map((player) => <tr key={player.name} className="border-t border-divider"><td className="py-2">{player.name}{player.out ? "" : " *"}</td>
            <td>{player.runs}</td><td>{player.balls}</td><td className="metric"><ScoreStat value={player.fours} tone="score-four" /></td><td className="metric"><ScoreStat value={player.sixes} tone="score-six" /></td></tr>)}</tbody>
        </table></div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-divider"><table className="panel-table text-left">
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col" className="metric"><span className="score-stat score-wicket">W</span></th></tr></thead>
          <tbody>{bowling.map((player) => <tr key={player.name} className="border-t border-divider"><td className="py-2">{player.name}</td>
            <td>{Math.floor(player.legalBalls / 6)}.{player.legalBalls % 6}</td><td>{player.runs}</td><td className="metric"><ScoreStat value={player.wickets} tone="score-wicket" /></td></tr>)}</tbody>
        </table></div>
        {card.summaries.find((summary) => summary.innings === score.innings)?.highlights.map((text) => <p key={text} className="mt-3 border-l-2 border-pitch pl-3 text-sm leading-relaxed text-muted">{text}</p>)}
      </section>)}</div>}
  </section>;
}
