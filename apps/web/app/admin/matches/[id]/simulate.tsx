"use client";

import type { BallEvent } from "@krikbuzz/contracts";
import Link from "next/link";
import { useState } from "react";
import { fanRequest } from "../../../_auth/client";

export function Simulate({ matchId }: { matchId: string }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function append() {
    if (pending) return;
    setPending(true); setMessage(""); setError("");
    try {
      const response = await fanRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }
      });
      if (!response.ok) throw new Error(response.status === 403 ? "Administrator access is required." : "The delivery couldn’t be added.");
      const { ball } = await response.json() as { ball: BallEvent };
      setMessage(`Delivery ${ball.seq} added. ${ball.score.battingTeam} are ${ball.score.runs}/${ball.score.wickets}.`);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Try again shortly."); }
    finally { setPending(false); }
  }

  return <div className="mt-5 space-y-3">
    <button type="button" className="rounded-lg bg-pitch px-4 py-2 text-white disabled:opacity-60" onClick={append} disabled={pending}>
      {pending ? "Adding delivery…" : "Add delivery"}</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    <Link className="block text-sm underline" href={`/matches/${matchId}`}>View match</Link>
  </div>;
}
