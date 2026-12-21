import { and, asc, eq, lte, notExists, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { pushReceipts, pushSubscriptions } from "./schema.js";

export function createPushStore(db: NodePgDatabase) {
  return {
    async subscribe(matchId: string, userId: string, endpoint: string, keys: { p256dh: string; auth: string }) {
      const [active] = await db.insert(pushSubscriptions).values({ matchId, userId, endpoint, ...keys })
        .onConflictDoUpdate({ target: [pushSubscriptions.matchId, pushSubscriptions.endpoint], set: keys,
          setWhere: eq(pushSubscriptions.userId, userId) }).returning({ id: pushSubscriptions.id });
      return Boolean(active);
    },
    async unsubscribe(matchId: string, userId: string, endpoint: string) {
      await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.matchId, matchId), eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
    },
    async pending(matchId: string, seq: number, happened: Date, limit: number) {
      return db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.matchId, matchId),
        lte(pushSubscriptions.createdAt, happened), notExists(db.select({ found: sql`1` }).from(pushReceipts)
          .where(and(eq(pushReceipts.subscriptionId, pushSubscriptions.id), eq(pushReceipts.seq, seq))))))
        .orderBy(asc(pushSubscriptions.id)).limit(limit);
    },
    async acknowledge(subscriptionId: string, seq: number) {
      await db.insert(pushReceipts).values({ subscriptionId, seq }).onConflictDoNothing();
    },
    async removeExpired(subscriptionId: string) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subscriptionId));
    }
  };
}

export type PushStore = ReturnType<typeof createPushStore>;
