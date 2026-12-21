import Link from "next/link";
import { notFound } from "next/navigation";
import type { MatchSnapshot } from "@krikbuzz/contracts";
import { MatchCentre } from "./match-centre";

const tabs = ["live", "scorecard", "predictions", "leaderboard", "chat", "ask"] as const;
export type MatchTab = (typeof tabs)[number];

export default async function MatchPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  if (!/^[\w-]{1,80}$/.test(id)) notFound();
  const upstream = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";
  const response = await fetch(new URL(`/api/matches/${encodeURIComponent(id)}/snapshot`, upstream), {
    cache: "no-store", signal: AbortSignal.timeout(2_500)
  }).catch(() => null);
  if (response?.status === 404) notFound();
  if (!response?.ok) return <section><h1 className="text-3xl font-bold">Match unavailable</h1>
    <p className="mt-2 text-muted">The match data couldn’t be loaded. Refresh the page to try again.</p>
    <Link className="mt-5 inline-block underline" href="/">Back to matches</Link></section>;
  const snapshot = await response.json() as MatchSnapshot;
  const socket = new URL(process.env.WS_ORIGIN ?? upstream);
  if (socket.protocol === "http:") socket.protocol = "ws:";
  if (socket.protocol === "https:") socket.protocol = "wss:";
  return <MatchCentre key={id} initial={snapshot} socketOrigin={socket.origin} initialTab={tabs.find((value) => value === tab) ?? "live"} />;
}
