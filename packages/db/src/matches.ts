import type { BallEvent, MatchSnapshot, MatchSummary, PredictionTarget } from "@krikbuzz/contracts";
import { demoIntervalMs, newFixture, playDelivery, upcomingOver } from "@krikbuzz/cricket";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { deliveries, jobs, matches, matchRuns, outbox, overs, simulationAudit, users } from "./schema.js";

export const matchSummaryFields = { id: matches.id, title: matches.title, status: matches.status, simulated: matches.simulated };
export const replayPageSize = 256;

export function overKey(matchId: string, target: PredictionTarget) {
  return and(eq(overs.matchId, matchId), eq(overs.run, target.run), eq(overs.innings, target.innings), eq(overs.number, target.over));
}

function sameOver(first: PredictionTarget, second: PredictionTarget | null) {
  return first.run === second?.run && first.innings === second.innings && first.over === second.over;
}

type SimulateOptions = { actorId: string; key?: string };
type AppendResult =
  | { status: "appended"; event: BallEvent; nextDue: Date }
  | { status: "not-due"; nextDue: Date }
  | { status: "missing" | "forbidden" | "not-simulated" };

export function createMatchStore(db: NodePgDatabase) {
  async function append(matchId: string, options?: SimulateOptions): Promise<AppendResult> {
    return db.transaction(async (tx) => {
      const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for("update");
      if (!match) return { status: "missing" };
      if (!match.simulated) return { status: "not-simulated" };

      const now = new Date();
      if (!options && match.nextDeliveryAt > now) return { status: "not-due", nextDue: match.nextDeliveryAt };
      if (options) {
        const [actor] = await tx.select({ role: users.role }).from(users).where(eq(users.id, options.actorId)).for("share");
        if (actor?.role !== "admin") return { status: "forbidden" };
        if (options.key) {
          const [prior] = await tx.select({ event: deliveries.event }).from(simulationAudit)
            .innerJoin(deliveries, and(eq(deliveries.matchId, simulationAudit.matchId), eq(deliveries.seq, simulationAudit.seq)))
            .where(and(eq(simulationAudit.matchId, matchId), eq(simulationAudit.userId, options.actorId), eq(simulationAudit.key, options.key)));
          if (prior) return { status: "appended", event: prior.event, nextDue: match.nextDeliveryAt };
        }
      }

      const [previous] = match.currentRun === 0 ? [] : await tx.select({ state: matchRuns.state, last: deliveries.event })
        .from(matchRuns).innerJoin(deliveries, and(eq(deliveries.matchId, matchId), eq(deliveries.seq, match.head)))
        .where(and(eq(matchRuns.matchId, matchId), eq(matchRuns.run, match.currentRun)));
      if (match.currentRun > 0 && !previous) throw new Error("Match head has no stored fixture state");

      const previousTarget = upcomingOver(previous?.state, previous?.last);
      const state = previous && !previous.state.result ? previous.state : newFixture(match.currentRun + 1);
      const { event, next } = playDelivery(state, match.head + 1, now);
      const target = upcomingOver(next, event);
      const finishedOver = event.legal && event.ballInOver === 6;
      const stage = finishedOver ? "complete" : event.score.inningsComplete ? "void" : "locked";
      const overRuns = event.batRuns + Object.values(event.extras).reduce((total, extra) => total + extra, 0);

      await tx.insert(overs).values({ matchId, run: event.run, innings: event.innings, number: event.over, status: stage, runs: overRuns })
        .onConflictDoUpdate({ target: [overs.matchId, overs.run, overs.innings, overs.number],
          set: { status: stage, runs: sql`${overs.runs} + ${overRuns}` } });
      if (previousTarget && !sameOver(previousTarget, event) && !sameOver(previousTarget, target)) {
        await tx.update(overs).set({ status: "void" }).where(and(overKey(matchId, previousTarget), eq(overs.status, "open")));
      }
      if (target) {
        await tx.insert(overs).values({ matchId, run: target.run, innings: target.innings, number: target.over, status: "open" })
          .onConflictDoNothing();
      }

      const nextDue = options ? match.nextDeliveryAt : new Date(now.getTime() + demoIntervalMs);
      await tx.insert(matchRuns).values({ matchId, run: event.run, state: next })
        .onConflictDoUpdate({ target: [matchRuns.matchId, matchRuns.run], set: { state: next } });
      await tx.insert(deliveries).values({ matchId, seq: event.seq, run: event.run, innings: event.innings, over: event.over, event });
      await tx.update(matches).set({ head: event.seq, currentRun: event.run, status: "live", nextDeliveryAt: nextDue })
        .where(eq(matches.id, matchId));
      await tx.insert(outbox).values({ matchId, event: { type: "ball", seq: event.seq } });
      await tx.insert(jobs).values({ matchId, seq: event.seq, kind: "commentary", entity: String(event.seq) });
      if (event.score.inningsComplete) {
        await tx.insert(jobs).values({ matchId, seq: event.seq, kind: "summary", entity: `${event.run}:${event.innings}` });
      }
      if (finishedOver) {
        await tx.insert(jobs).values({ matchId, seq: event.seq, kind: "settle", entity: `${event.run}:${event.innings}:${event.over}` });
      }
      if (event.wicket) await tx.insert(jobs).values({ matchId, seq: event.seq, kind: "wicket", entity: String(event.seq) });
      if (options) await tx.insert(simulationAudit).values({ matchId, userId: options.actorId, seq: event.seq, key: options.key });
      return { status: "appended", event, nextDue };
    });
  }

  return {
    append,
    async listMatches(): Promise<MatchSummary[]> {
      return db.select(matchSummaryFields).from(matches).orderBy(matches.id);
    },
    async head(matchId: string) {
      const [row] = await db.select({ head: matches.head }).from(matches).where(eq(matches.id, matchId));
      return row?.head;
    },
    async heads(matchIds: string[]) {
      return db.select({ id: matches.id, head: matches.head }).from(matches).where(inArray(matches.id, matchIds));
    },
    async balls(matchId: string, since: number, through: number, limit = replayPageSize) {
      const rows = await db.select({ event: deliveries.event }).from(deliveries)
        .where(and(eq(deliveries.matchId, matchId), gt(deliveries.seq, since), lte(deliveries.seq, through)))
        .orderBy(asc(deliveries.seq)).limit(limit);
      return rows.map((row) => row.event);
    },
    async snapshot(matchId: string): Promise<MatchSnapshot | undefined> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ match: matchSummaryFields, head: matches.head, run: matches.currentRun })
          .from(matches).where(eq(matches.id, matchId));
        if (!row) return undefined;
        const [fixture] = await tx.select({ state: matchRuns.state }).from(matchRuns)
          .where(and(eq(matchRuns.matchId, matchId), eq(matchRuns.run, row.run)));
        const recent = await tx.select({ event: deliveries.event }).from(deliveries)
          .where(and(eq(deliveries.matchId, matchId), eq(deliveries.run, row.run))).orderBy(desc(deliveries.seq)).limit(24);
        const latest = recent[0]?.event;
        return { match: row.match, head: row.head, score: latest?.score ?? null,
          predictionTarget: upcomingOver(fixture?.state, latest), balls: recent.map((ball) => ball.event).reverse() };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },
    async innings(matchId: string, run: number, innings?: number) {
      const records = await db.select({ event: deliveries.event }).from(deliveries)
        .where(and(eq(deliveries.matchId, matchId), eq(deliveries.run, run), innings === undefined ? undefined : eq(deliveries.innings, innings)))
        .orderBy(asc(deliveries.seq));
      return records.map(({ event }) => event);
    }
  };
}

export type MatchStore = ReturnType<typeof createMatchStore>;
