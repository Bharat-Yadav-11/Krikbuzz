"use client";

import type { ChatMessage, InningsSummary, LeaderboardEntry, PredictionBucket, PredictionTarget, Scoreboard } from "@krikbuzz/contracts";
import { predictionBuckets } from "@krikbuzz/contracts";
import { ChevronRight, Mic, SendHorizontal, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { fanRequest } from "../../_auth/client";

export const panelClass = "surface p-5 sm:p-6";
const inputClass = "min-h-11 rounded-xl border border-divider bg-soft px-3 py-2.5 text-ink";
const buttonClass = "action-primary";
const panelHeading = "text-[1.35rem] leading-tight font-extrabold tracking-[-.045em] sm:text-2xl";

function showError(error: unknown) { return error instanceof Error ? error.message : "Try again shortly."; }

async function post(path: string, body: object, extraHeaders?: Record<string, string>) {
  const response = await fanRequest(path, { method: "POST", headers: { "Content-Type": "application/json", ...extraHeaders }, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) {
    const detail: Record<string, string> = {
      PREDICTION_LOCKED: "This over has already started or is no longer open.",
      ALREADY_PREDICTED: "You’ve already picked a bucket for this over.",
      MESSAGE_REJECTED: "That message didn’t pass moderation.",
      MODERATION_UNAVAILABLE: "Chat moderation is temporarily unavailable. Try again shortly.",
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
  const [results, setResults] = useState<{ innings: number; over: number; bucket: PredictionBucket; points: number | null; status: string }[]>([]);
  const run = target?.run ?? score?.run ?? 1;
  const over = target?.over;
  const innings = target?.innings;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function load() {
      void fanRequest(`${base}/predictions?run=${run}`).then(async (response) => {
        if (!response.ok || !active) return;
        const value = await response.json();
        if (!active) return;
        setResults(value.predictions);
        timer = setTimeout(load, 6_000);
      }).catch(() => undefined);
    }
    load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [base, run, over, innings, message]);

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
    <h2 className={panelHeading}>Predict the next over</h2>
    {target ? <form onSubmit={predict} className="mt-4 space-y-4">
      <fieldset className="grid grid-cols-3 gap-2 sm:gap-3" disabled={pending}>
        <legend className="mb-3 text-sm font-semibold text-muted">Innings {target.innings}, over {target.over} · total runs</legend>
        {predictionBuckets.map((bucket) => <label key={bucket} className="flex min-h-[3.5rem] cursor-pointer items-center justify-center gap-2 rounded-xl border border-divider px-2 py-2.5 text-sm font-extrabold transition hover:bg-paper has-checked:border-[#669f7e] has-checked:bg-mint sm:text-base">
          <input className="accent-pitch" name="bucket" type="radio" value={bucket} checked={selection === bucket} onChange={() => setSelection(bucket)} /> <span>{bucket}</span>
        </label>)}
      </fieldset>
      <button className={buttonClass} disabled={pending || !selection}>{pending ? "Saving…" : "Submit prediction"}</button>
      {message && <p role="status" className="text-sm text-pitch">{message}</p>}
      <ActionError message={error} base={base} tab="predictions" />
    </form> : <p className="mt-3 text-muted">Predictions open when the next over is known.</p>}
    {results.length > 0 && <ul className="mt-5 divide-y divide-divider border-t border-divider">
      {results.map((result) => <li key={`${result.innings}-${result.over}`} className="py-2 text-sm">
        Innings {result.innings}, over {result.over} · {result.bucket} · {result.status === "void" ? "Void" : result.points === null ? "Pending" : `${result.points} points`}
      </li>)}
    </ul>}
  </section>;
}

export function LeaderboardPanel({ rankings }: { rankings: LeaderboardEntry[] }) {
  return <section className={panelClass}>
    <h2 className={panelHeading}>Leaderboard</h2>
    {rankings.length ? <table className="mt-4 w-full text-left text-sm">
      <thead><tr className="bg-paper text-muted"><th scope="col" className="rounded-l-lg px-3 py-2.5">Rank</th><th scope="col">Fan</th><th scope="col" className="rounded-r-lg px-3 text-right">Points</th></tr></thead>
      <tbody>{rankings.map((entry) => <tr key={entry.userId} className="border-t border-divider">
        <td className="px-3 py-3 font-extrabold">{entry.rank}</td><td className="font-bold">{entry.name}</td><td className="px-3 text-right font-extrabold tabular-nums text-pitch">{entry.points}</td></tr>)}</tbody>
    </table> : <p className="mt-3 text-muted">Scores appear here after predictions are settled.</p>}
  </section>;
}

export function ChatPanel({ base, messages, onMessage }: { base: string; messages: ChatMessage[]; onMessage: (message: ChatMessage) => void }) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !text.trim()) return;
    setPending(true); setError("");
    try {
      const { message } = await post(`${base}/chat`, { text }, { "Idempotency-Key": crypto.randomUUID() });
      onMessage(message);
      setText("");
    } catch (problem) { setError(showError(problem)); }
    finally { setPending(false); }
  }

  return <section className={panelClass}>
    <h2 className={panelHeading}>Fan chat</h2>
    {messages.length ? <ol className="mt-4 max-h-80 overflow-y-auto divide-y divide-divider" aria-label="Recent chat messages">
      {messages.map((message) => <li key={message.seq} className="flex min-w-0 gap-3 py-3 text-sm"><span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-mint text-xs font-extrabold text-pitch">{message.name.slice(0, 1).toUpperCase()}</span><div className="min-w-0 break-words"><strong>{message.name}</strong><p className="mt-1 leading-relaxed">{message.text}</p></div></li>)}
    </ol> : <p className="mt-3 text-muted">No messages yet.</p>}
    <form onSubmit={submit} className="mt-4 space-y-3">
      <label htmlFor="chat-message" className="block text-sm font-medium">Your message</label>
      <div className="flex gap-2"><input id="chat-message" maxLength={400} className={`${inputClass} min-w-0 flex-1`}
        value={text} onChange={(event) => setText(event.target.value)} disabled={pending} required />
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
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-mint px-3 py-1 text-xs font-extrabold text-pitch hover:underline" onClick={() => setQuestion(example)}>{example} <ChevronRight size={13} aria-hidden="true" /></button>)}
    </div>
    <form onSubmit={ask} className="mt-4 space-y-3">
      <label htmlFor="match-question" className="block text-sm font-medium">Your question</label>
      <input id="match-question" className={`${inputClass} w-full`} value={question} maxLength={300} required
        onChange={(event) => setQuestion(event.target.value)} />
      <div className="flex gap-2"><button className={buttonClass} disabled={pending || !question.trim()}>{pending ? "Checking match data…" : "Ask"}</button>
        <button type="button" onClick={speak} disabled={listening} className="action-secondary"><Mic size={16} aria-hidden="true" />
          {listening ? "Listening…" : "Use voice"}</button></div>
      <ActionError message={error} base={base} tab="ask" />
    </form>
    {answer && <p role="status" className="mt-4 rounded-xl bg-mint p-4 font-semibold text-pitch">{answer}</p>}
  </section>;
}

type Batting = { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean };
type Bowling = { name: string; legalBalls: number; runs: number; wickets: number };
export type Scorecard = { run: number; innings: { score: Scoreboard; batting: Batting[]; bowling: Bowling[] }[]; summaries: InningsSummary[] };

export function ScorecardPanel({ card, unavailable }: { card: Scorecard | null; unavailable: boolean }) {
  return <section className={panelClass}>
    <h2 className={panelHeading}>Scorecard</h2>
    {unavailable && <p role="status" className="mt-3 text-muted">The scorecard couldn’t be refreshed. Retrying shortly.</p>}
    {!card ? (!unavailable && <p role="status" className="mt-3 text-muted">Loading scorecard…</p>) : !card.innings.length ? <p className="mt-3 text-muted">The first innings hasn’t started.</p> :
      <div className="mt-4 space-y-6">{card.innings.map(({ score, batting, bowling }) => <section key={score.innings}>
        <h3 className="text-base font-extrabold sm:text-lg">{score.battingTeam} · {score.runs}/{score.wickets} ({score.overs})</h3>
        <div className="mt-3 overflow-x-auto rounded-xl"><table className="panel-table text-left">
          <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
          <tbody>{batting.map((player) => <tr key={player.name} className="border-t border-divider"><td className="py-2">{player.name}{player.out ? "" : " *"}</td>
            <td>{player.runs}</td><td>{player.balls}</td><td>{player.fours}</td><td>{player.sixes}</td></tr>)}</tbody>
        </table></div>
        <div className="mt-3 overflow-x-auto rounded-xl"><table className="panel-table text-left">
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th></tr></thead>
          <tbody>{bowling.map((player) => <tr key={player.name} className="border-t border-divider"><td className="py-2">{player.name}</td>
            <td>{Math.floor(player.legalBalls / 6)}.{player.legalBalls % 6}</td><td>{player.runs}</td><td>{player.wickets}</td></tr>)}</tbody>
        </table></div>
        {card.summaries.find((summary) => summary.innings === score.innings)?.highlights.map((text) => <p key={text} className="mt-2 text-sm text-muted">{text}</p>)}
      </section>)}</div>}
  </section>;
}
