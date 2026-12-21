import type { MatchSnapshot, MatchesResponse } from "@krikbuzz/contracts";
import { ArrowRight, ArrowUpRight, ListFilter, Radio, Sparkles, Target } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { FeaturedScore } from "./_matches/featured-score";
import { apiUrl, socketOrigin } from "./_matches/upstream";
import { MatchBadge } from "./_matches/visuals";

async function load<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(apiUrl(path), { cache: "no-store", signal: AbortSignal.timeout(2_500) });
    return response.ok ? await response.json() as T : undefined;
  } catch { return undefined; }
}

const tools = [
  { label: "Scorecard", description: "Batting and bowling figures", tab: "scorecard", Icon: ListFilter },
  { label: "Predict the next over", description: "Pick a run range and earn points", tab: "predictions", Icon: Target },
  { label: "Ask the Match", description: "Answers from the match data", tab: "ask", Icon: Sparkles }
];

export default async function MatchDirectory() {
  const [directory, demo] = await Promise.all([
    load<MatchesResponse>("/api/matches"),
    load<MatchSnapshot>("/api/matches/demo/snapshot")
  ]);
  const featured = demo?.match ?? directory?.matches.find((match) => match.status === "live") ?? directory?.matches[0];
  const matchPath = featured ? `/matches/${featured.id}` : "#matches";
  const matches = directory?.matches ?? (demo ? [demo.match] : []);

  return <>
    <section aria-labelledby="intro-title" className="relative isolate flex min-h-[24rem] flex-col justify-center overflow-hidden rounded-[1.4rem] bg-forest px-6 py-10 text-white sm:min-h-[25rem] sm:px-12 lg:min-h-[27rem] lg:px-15">
      <Image src="/cricket-night.webp" alt="" fill preload sizes="(max-width: 768px) 100vw, 1216px" className="hero-image -z-20" />
      <div aria-hidden="true" className="hero-shade absolute inset-0 -z-10" />
      <div className="max-w-[32rem]">
        <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-[#113b2db3] px-3 py-1.5 text-xs font-extrabold text-[#e6f4dd]">
          <Radio size={15} aria-hidden="true" /> Cricket match centre
        </span>
        <h1 id="intro-title" className="mt-4 text-[clamp(2.75rem,7vw,5.15rem)] leading-[.99] font-extrabold tracking-[-.075em]">
          Live cricket.<br /><span className="text-lime">Ball by ball.</span>
        </h1>
        <p className="mt-5 max-w-[25rem] text-sm leading-relaxed font-semibold text-[#e0ede3] sm:text-base">
          Follow the score, see every delivery, and predict what happens in the next over.
        </p>
        <Link className="action-lime mt-6" href={matchPath}>{featured ? "Open match centre" : "Browse matches"} <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
    </section>

    <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)] lg:gap-8">
      <section id="matches" aria-labelledby="matches-title" className="scroll-mt-4">
        <h2 id="matches-title" className="mb-4 text-[1.65rem] leading-tight font-extrabold tracking-[-.055em]">Matches</h2>
        {!directory && !demo && <p role="status" className="surface p-5 text-sm text-muted">The match directory is temporarily unavailable. Refresh to try again.</p>}
        {directory && !matches.length && <p className="surface p-5 text-sm text-muted">No matches are scheduled.</p>}
        {matches.length > 0 && <ul aria-label="Cricket matches" className="space-y-3">
          {matches.map((match) => <li key={match.id}>
            {demo?.match.id === match.id ? <FeaturedScore initial={demo} origin={socketOrigin()} /> :
              <Link className="surface flex min-h-20 items-center justify-between gap-3 px-5 py-3 hover:border-[#a8c7b5]" href={`/matches/${match.id}`}>
                <div><h3 className="text-base font-extrabold">{match.title}</h3>{match.simulated && <p className="mt-0.5 text-xs text-muted">Simulated match</p>}</div>
                <MatchBadge status={match.status} />
              </Link>}
          </li>)}
        </ul>}
      </section>
      {featured && <aside aria-labelledby="tools-title">
        <h2 id="tools-title" className="mb-4 text-[1.65rem] leading-tight font-extrabold tracking-[-.055em]">Match tools</h2>
        <ul className="surface divide-y divide-divider overflow-hidden">
          {tools.map(({ label, description, tab, Icon }) => <li key={tab}>
            <Link href={`${matchPath}?tab=${tab}`} className="group flex min-h-[72px] items-center gap-3.5 px-4 py-3 transition hover:bg-soft sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-mint text-pitch"><Icon size={19} aria-hidden="true" /></span>
              <span className="min-w-0 grow"><strong className="block text-[.88rem] font-extrabold">{label}</strong><span className="mt-0.5 block text-xs text-muted">{description}</span></span>
              <ArrowUpRight className="shrink-0 text-muted transition group-hover:text-pitch" size={16} aria-hidden="true" />
            </Link>
          </li>)}
        </ul>
      </aside>}
    </div>
  </>;
}
