import type { MatchSnapshot } from "@krikbuzz/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiUrl, socketOrigin } from "../../../_matches/upstream";
import { Simulate } from "./simulate";

export const metadata: Metadata = { title: "Match simulator | Krikbuzz Live" };

export default async function AdminMatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[\w-]{1,80}$/.test(id)) notFound();
  const response = await fetch(apiUrl(`/api/matches/${encodeURIComponent(id)}/snapshot`), {
    cache: "no-store", signal: AbortSignal.timeout(2_500)
  }).catch(() => null);
  if (response?.status === 404) notFound();
  if (!response?.ok) return (
    <section className="surface mx-auto max-w-2xl p-6 sm:p-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Match simulator unavailable</h1>
      <p className="mt-2 text-muted">The match data couldn’t be loaded. Refresh the page to try again.</p>
      <Link className="action-secondary mt-5" href="/#matches">Browse matches</Link>
    </section>
  );

  const snapshot = await response.json() as MatchSnapshot;
  if (!snapshot.match.simulated) notFound();
  return <Simulate key={id} initial={snapshot} socketOrigin={socketOrigin()} />;
}
