import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { createAuthStore } from "./auth.js";
import { createEngagementStore } from "./engagement.js";
import { createJobStore } from "./jobs.js";
import { createMatchStore } from "./matches.js";
import { createPushStore } from "./push.js";
import { deliveries, matches, users } from "./schema.js";

export type { AuthStore } from "./auth.js";
export type { EngagementStore } from "./engagement.js";
export type { WorkItem, WorkKind } from "./jobs.js";
export type { PushStore } from "./push.js";
export { replayPageSize, type MatchStore } from "./matches.js";

export function openDatabase(connectionString: string) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2_000,
    query_timeout: 3_000,
    statement_timeout: 2_500
  });

  const db = drizzle(pool);
  const live = createMatchStore(db);

  return {
    auth: createAuthStore(db),
    live,
    engagement: createEngagementStore(db),
    jobs: createJobStore(db),
    push: createPushStore(db),
    async checkReadiness() {
      await db.select({ ready: sql<number>`1` }).from(matches).limit(1);
      await db.select({ ready: sql<number>`1` }).from(users).limit(1);
      await db.select({ ready: sql<number>`1` }).from(deliveries).limit(1);
    },
    listMatches: live.listMatches,
    onIdleError(report: (error: Error) => void) {
      pool.on("error", report);
    },
    async close() {
      await pool.end();
    }
  };
}
