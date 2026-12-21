import { boolean, pgEnum, pgTable, text } from "drizzle-orm/pg-core";

export const matchStatus = pgEnum("match_status", ["scheduled", "live", "complete"]);

export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  simulated: boolean("simulated").notNull().default(false),
  status: matchStatus("status").notNull().default("scheduled")
});
