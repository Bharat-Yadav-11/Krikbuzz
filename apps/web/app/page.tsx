import type { MatchStatus, MatchesResponse } from "@krikbuzz/contracts";
import Link from "next/link";

const statusLabel: Record<MatchStatus, string> = {
  scheduled: "Scheduled",
  live: "Live",
  complete: "Completed"
};

async function getMatches(): Promise<MatchesResponse | null> {
  try {
    const url = new URL("/api/matches", process.env.API_ORIGIN ?? "http://127.0.0.1:4000");
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(2_500)
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export default async function MatchDirectory() {
  const directory = await getMatches();

  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Matches</h1>
      <div className="mt-7 rounded-2xl border border-divider bg-white">
        {directory === null ? (
          <p className="p-6 text-muted">Couldn’t load matches. Refresh the page to try again.</p>
        ) : directory.matches.length === 0 ? (
          <p className="p-6 text-muted">No matches are scheduled.</p>
        ) : (
          <ul aria-label="Cricket matches" className="divide-y divide-divider">
            {directory.matches.map((match) => (
              <li key={match.id} className="flex flex-wrap items-start justify-between gap-3 p-6">
                <div>
                  <h2 className="text-lg font-semibold"><Link className="hover:underline" href={`/matches/${match.id}`}>{match.title}</Link></h2>
                  {match.simulated && <p className="mt-1 text-sm text-muted">Simulated match</p>}
                </div>
                <span className="rounded-full bg-paper px-3 py-1 text-sm font-medium text-pitch">
                  {statusLabel[match.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
