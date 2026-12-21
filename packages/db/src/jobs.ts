import { randomUUID } from "node:crypto";
import type { BallEvent, InningsSummary, MatchComment } from "@krikbuzz/contracts";
import { awardPrediction } from "@krikbuzz/cricket";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { overKey } from "./matches.js";
import { commentary, inningsSummaries, jobs, outbox, overs, predictions } from "./schema.js";

export type WorkItem = typeof jobs.$inferSelect;
export type WorkKind = WorkItem["kind"];

export function createJobStore(db: NodePgDatabase) {
  return {
    async claimNotifications(limit = 32) {
      return db.transaction(async (tx) => {
        const rows = await tx.select({ id: outbox.id }).from(outbox).where(lte(outbox.availableAt, new Date()))
          .orderBy(asc(outbox.id)).limit(limit).for("update", { skipLocked: true });
        if (rows.length === 0) return [];
        return tx.update(outbox).set({ lease: randomUUID(), availableAt: new Date(Date.now() + 3_000) })
          .where(inArray(outbox.id, rows.map(({ id }) => id))).returning();
      });
    },
    async acknowledgeNotification(id: number, lease: string) {
      await db.delete(outbox).where(and(eq(outbox.id, id), eq(outbox.lease, lease)));
    },
    async claim(kind: WorkKind, limit = 1) {
      return db.transaction(async (tx) => {
        const rows = await tx.select({ id: jobs.id }).from(jobs)
          .where(and(eq(jobs.kind, kind), isNull(jobs.failedAt), lte(jobs.availableAt, new Date())))
          .orderBy(asc(jobs.id)).limit(limit).for("update", { skipLocked: true });
        if (rows.length === 0) return [];
        return tx.update(jobs).set({ lease: randomUUID(), availableAt: new Date(Date.now() + 20_000), attempts: sql`${jobs.attempts} + 1` })
          .where(inArray(jobs.id, rows.map(({ id }) => id))).returning();
      });
    },
    async defer(job: WorkItem, delay: number) {
      if (!job.lease) return;
      await db.update(jobs).set({ lease: null, availableAt: new Date(Date.now() + delay) })
        .where(and(eq(jobs.id, job.id), eq(jobs.lease, job.lease)));
    },
    async saveComment(job: WorkItem, comment: MatchComment, model: string | null, retryAfter?: number) {
      if (!job.lease) return;
      const lease = job.lease;
      await db.transaction(async (tx) => {
        const key = and(eq(jobs.id, job.id), eq(jobs.lease, lease));
        const rows = retryAfter === undefined
          ? await tx.delete(jobs).where(key).returning({ id: jobs.id })
          : await tx.update(jobs).set({ lease: null, availableAt: new Date(Date.now() + retryAfter),
            failedAt: job.attempts >= 6 ? new Date() : null }).where(key).returning({ id: jobs.id });
        if (!rows.length) return;
        const written = await tx.insert(commentary).values({ matchId: job.matchId, seq: comment.seq, comment, model })
          .onConflictDoUpdate({ target: [commentary.matchId, commentary.seq], set: { comment, model },
            setWhere: sql`${comment.generated} = true` }).returning({ seq: commentary.seq });
        if (written.length) await tx.insert(outbox).values({ matchId: job.matchId, event: { type: "commentary", comment } });
      });
    },
    async saveSummary(job: WorkItem, summary: InningsSummary) {
      if (!job.lease) return;
      const lease = job.lease;
      await db.transaction(async (tx) => {
        const owned = await tx.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.lease, lease))).returning();
        if (!owned.length) return;
        await tx.insert(inningsSummaries).values({ matchId: job.matchId, run: summary.run, innings: summary.innings, summary })
          .onConflictDoNothing();
        await tx.insert(outbox).values({ matchId: job.matchId, event: { type: "innings-summary", summary } });
      });
    },
    async settle(job: WorkItem, ball: BallEvent) {
      if (!job.lease) return;
      const lease = job.lease;
      await db.transaction(async (tx) => {
        const owned = await tx.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.lease, lease))).returning();
        if (!owned.length) return;
        const key = overKey(job.matchId, ball);
        const [over] = await tx.select().from(overs).where(key).for("update");
        if (over?.status !== "complete" || over.settled) return;
        await tx.update(predictions).set({ points: sql`case ${predictions.bucket}
          when '0-5' then ${awardPrediction("0-5", over.runs)}::int
          when '6-10' then ${awardPrediction("6-10", over.runs)}::int
          else ${awardPrediction("11+", over.runs)}::int end` })
          .where(and(eq(predictions.matchId, job.matchId), eq(predictions.run, ball.run), eq(predictions.innings, ball.innings), eq(predictions.over, ball.over)));
        await tx.update(overs).set({ settled: true }).where(key);
        await tx.insert(outbox).values({ matchId: job.matchId, event: { type: "leaderboard", run: ball.run } });
      });
    },
    async fail(job: WorkItem) {
      if (job.lease) await db.update(jobs).set({ lease: null, failedAt: new Date() })
        .where(and(eq(jobs.id, job.id), eq(jobs.lease, job.lease)));
    },
    async complete(job: WorkItem) {
      if (job.lease) await db.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.lease, job.lease)));
    }
  };
}
