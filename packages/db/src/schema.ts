import { boolean, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const matchStatus = pgEnum("match_status", ["scheduled", "live", "complete"]);

export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  simulated: boolean("simulated").notNull().default(false),
  status: matchStatus("status").notNull().default("scheduled")
});

export const userRole = pgEnum("user_role", ["fan", "admin"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull().default("fan"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  refreshDigest: text("refresh_digest").notNull().unique(),
  previousRefreshDigest: text("previous_refresh_digest").unique(),
  rotatedAt: timestamp("rotated_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true })
}, (table) => [index().on(table.userId), index().on(table.expiresAt)]);

export const accessTokens = pgTable("access_tokens", {
  digest: text("digest").primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
}, (table) => [index().on(table.sessionId), index().on(table.expiresAt)]);

export const roleChanges = pgTable("role_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  previousRole: userRole("previous_role").notNull(),
  newRole: userRole("new_role").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow()
});
