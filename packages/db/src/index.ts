import type { MatchSummary } from "@krikbuzz/contracts";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { createAuthStore } from "./auth.js";
import { matches, users } from "./schema.js";

export type { AuthStore } from "./auth.js";

export function openDatabase(connectionString: string) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2_000,
    query_timeout: 3_000,
    statement_timeout: 2_500
  });

  const db = drizzle(pool);

  return {
    auth: createAuthStore(db),
    async checkReadiness() {
      await db.select({ ready: sql<number>`1` }).from(matches).limit(1);
      await db.select({ ready: sql<number>`1` }).from(users).limit(1);
    },
    async listMatches(): Promise<MatchSummary[]> {
      return db.select().from(matches).orderBy(matches.id);
    },
    onIdleError(report: (error: Error) => void) {
      pool.on("error", report);
    },
    async close() {
      await pool.end();
    }
  };
}
