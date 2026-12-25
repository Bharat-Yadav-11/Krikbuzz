import type { AuthUser, ChatMessage, LeaderboardEntry, PredictionBucket } from "@krikbuzz/contracts";
import { and, asc, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { chatMessages, chatRooms, commentary, deliveries, inningsSummaries, matches, outbox, overs, predictions, users } from "./schema.js";

function predictionKey(matchId: string, run: number, innings: number, over: number) {
  return and(eq(predictions.matchId, matchId), eq(predictions.run, run), eq(predictions.innings, innings), eq(predictions.over, over));
}

function publicChat(row: { seq: number; name: string; text: string; sentAt: Date }): ChatMessage {
  return { seq: row.seq, name: row.name, text: row.text, sentAt: row.sentAt.toISOString() };
}

export function createEngagementStore(db: NodePgDatabase) {
  return {
    async predict(matchId: string, userId: string, input: { innings: number; over: number; bucket: PredictionBucket }, run?: number) {
      return db.transaction(async (tx) => {
        const [match] = await tx.select({ run: matches.currentRun }).from(matches).where(eq(matches.id, matchId));
        if (!match) return { status: "missing" } as const;
        const [target] = await tx.select().from(overs)
          .where(and(eq(overs.matchId, matchId), eq(overs.innings, input.innings), eq(overs.number, input.over),
            run === undefined ? eq(overs.status, "open") : eq(overs.run, run)))
          .orderBy(desc(overs.run)).limit(1).for("share");
        if (!target) return { status: "locked" } as const;
        const key = and(predictionKey(matchId, target.run, input.innings, input.over), eq(predictions.userId, userId));
        const [existing] = await tx.select().from(predictions).where(key);
        if (existing) return existing.bucket === input.bucket
          ? { status: "existing", prediction: existing } as const : { status: "duplicate" } as const;
        if (target.status !== "open") return { status: "locked" } as const;

        const [inserted] = await tx.insert(predictions).values({ matchId, run: target.run, userId, ...input })
          .onConflictDoNothing().returning();
        if (inserted) return { status: "created", prediction: inserted } as const;
        const [winner] = await tx.select().from(predictions).where(key);
        return winner?.bucket === input.bucket
          ? { status: "existing", prediction: winner } as const : { status: "duplicate" } as const;
      });
    },
    async predictionHistory(matchId: string, userId: string, run?: number, offset = 0, settledOnly = false) {
      return db.select({ run: predictions.run, innings: predictions.innings, over: predictions.over,
        bucket: predictions.bucket, points: predictions.points, status: overs.status, runs: overs.runs })
        .from(predictions).innerJoin(overs, and(eq(predictions.matchId, overs.matchId), eq(predictions.run, overs.run),
          eq(predictions.innings, overs.innings), eq(predictions.over, overs.number)))
        .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, userId),
          run === undefined ? undefined : eq(predictions.run, run), settledOnly ? isNotNull(predictions.points) : undefined))
        .orderBy(desc(predictions.run), desc(predictions.innings), desc(predictions.over))
        .limit(run === undefined ? 21 : 40).offset(offset);
    },
    async leaderboard(matchId: string, run?: number) {
      const [match] = await db.select({ run: matches.currentRun }).from(matches).where(eq(matches.id, matchId));
      if (!match) return undefined;
      const selectedRun = run ?? null;
      const points = sql<number>`sum(${predictions.points})::int`;
      const exactHits = sql<number>`count(*) filter (where ${predictions.points} = 10)::int`;
      const rows = await db.select({ userId: users.id, name: users.name, points, exactHits }).from(predictions)
        .innerJoin(users, eq(predictions.userId, users.id))
        .where(and(eq(predictions.matchId, matchId), run === undefined ? undefined : eq(predictions.run, run), isNotNull(predictions.points)))
        .groupBy(users.id, users.name).orderBy(desc(points), desc(exactHits), asc(users.id)).limit(10);
      const leaderboard: LeaderboardEntry[] = rows.map((entry, index) => ({ rank: index + 1, ...entry }));
      return { run: selectedRun, leaderboard };
    },
    async chat(matchId: string, since?: number) {
      const latest = since === undefined;
      const rows = await db.select().from(chatMessages).where(and(eq(chatMessages.matchId, matchId),
        latest ? undefined : gt(chatMessages.seq, since))).orderBy(latest ? desc(chatMessages.seq) : asc(chatMessages.seq)).limit(100);
      return (latest ? rows.reverse() : rows).map(publicChat);
    },
    async appendChat(matchId: string, user: AuthUser, text: string, moderator: string, key?: string) {
      return db.transaction(async (tx) => {
        await tx.insert(chatRooms).values({ matchId }).onConflictDoNothing();
        const [room] = await tx.select().from(chatRooms).where(eq(chatRooms.matchId, matchId)).for("update");
        if (!room) throw new Error("Chat room insert returned no row");
        if (key) {
          const [existing] = await tx.select().from(chatMessages).where(and(eq(chatMessages.matchId, matchId),
            eq(chatMessages.userId, user.id), eq(chatMessages.idempotencyKey, key)));
          if (existing) return { message: publicChat(existing), conflict: existing.text !== text };
        }
        const seq = room.head + 1;
        const [record] = await tx.insert(chatMessages).values({ matchId, seq, userId: user.id, name: user.name,
          text, moderator, idempotencyKey: key }).returning();
        if (!record) throw new Error("Chat insert returned no row");
        await tx.update(chatRooms).set({ head: seq }).where(eq(chatRooms.matchId, matchId));
        const message = publicChat(record);
        await tx.insert(outbox).values({ matchId, event: { type: "chat", message } });
        return { message, conflict: false };
      });
    },
    async commentary(matchId: string, since: number) {
      const rows = await db.select({ value: commentary.comment }).from(commentary)
        .where(and(eq(commentary.matchId, matchId), gt(commentary.seq, since))).orderBy(desc(commentary.seq)).limit(100);
      return rows.reverse().map((row) => row.value);
    },
    async summaries(matchId: string, run: number) {
      const rows = await db.select({ value: inningsSummaries.summary }).from(inningsSummaries)
        .where(and(eq(inningsSummaries.matchId, matchId), eq(inningsSummaries.run, run))).orderBy(inningsSummaries.innings);
      return rows.map((row) => row.value);
    },
    async ball(matchId: string, seq: number) {
      const [row] = await db.select({ event: deliveries.event }).from(deliveries)
        .where(and(eq(deliveries.matchId, matchId), eq(deliveries.seq, seq)));
      return row?.event;
    }
  };
}

export type EngagementStore = ReturnType<typeof createEngagementStore>;
