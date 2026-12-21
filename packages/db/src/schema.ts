import type { BallEvent, InningsSummary, MatchComment, RoomEvent } from "@krikbuzz/contracts";
import type { FixtureState } from "@krikbuzz/cricket";
import { bigint, bigserial, boolean, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const matchStatus = pgEnum("match_status", ["scheduled", "live", "complete"]);

export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  simulated: boolean("simulated").notNull().default(false),
  status: matchStatus("status").notNull().default("scheduled"),
  head: bigint("head", { mode: "number" }).notNull().default(0),
  currentRun: integer("current_run").notNull().default(0),
  nextDeliveryAt: timestamp("next_delivery_at", { withTimezone: true }).notNull().defaultNow()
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

export const matchRuns = pgTable("match_runs", {
  matchId: text("match_id").notNull().references(() => matches.id),
  run: integer("run").notNull(),
  state: jsonb("state").$type<FixtureState>().notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [primaryKey({ columns: [t.matchId, t.run] })]);

export const deliveries = pgTable("deliveries", {
  matchId: text("match_id").notNull().references(() => matches.id),
  seq: bigint("seq", { mode: "number" }).notNull(),
  run: integer("run").notNull(),
  innings: integer("innings").notNull(),
  over: integer("over").notNull(),
  event: jsonb("event").$type<BallEvent>().notNull()
}, (t) => [primaryKey({ columns: [t.matchId, t.seq] }), index().on(t.matchId, t.run, t.innings, t.seq)]);

export const overStatus = pgEnum("over_status", ["open", "locked", "complete", "void"]);
export const predictionBucket = pgEnum("prediction_bucket", ["0-5", "6-10", "11+"]);

export const overs = pgTable("overs", {
  matchId: text("match_id").notNull().references(() => matches.id),
  run: integer("run").notNull(),
  innings: integer("innings").notNull(),
  number: integer("number").notNull(),
  status: overStatus("status").notNull(),
  runs: integer("runs").notNull().default(0),
  settled: boolean("settled").notNull().default(false)
}, (t) => [primaryKey({ columns: [t.matchId, t.run, t.innings, t.number] })]);

export const predictions = pgTable("predictions", {
  matchId: text("match_id").notNull().references(() => matches.id),
  run: integer("run").notNull(),
  innings: integer("innings").notNull(),
  over: integer("over").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id),
  bucket: predictionBucket("bucket").notNull(),
  points: integer("points")
}, (t) => [primaryKey({ columns: [t.matchId, t.run, t.innings, t.over, t.userId] })]);

export const chatRooms = pgTable("chat_rooms", {
  matchId: text("match_id").primaryKey().references(() => matches.id),
  head: bigint("head", { mode: "number" }).notNull().default(0)
});

export const chatMessages = pgTable("chat_messages", {
  matchId: text("match_id").notNull().references(() => chatRooms.matchId),
  seq: bigint("seq", { mode: "number" }).notNull(),
  userId: uuid("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  text: text("text").notNull(),
  moderator: text("moderator").notNull(),
  idempotencyKey: text("idempotency_key"),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [primaryKey({ columns: [t.matchId, t.seq] }), unique().on(t.matchId, t.userId, t.idempotencyKey)]);

export const commentary = pgTable("delivery_commentary", {
  matchId: text("match_id").notNull().references(() => matches.id),
  seq: bigint("seq", { mode: "number" }).notNull(),
  comment: jsonb("comment").$type<MatchComment>().notNull(),
  model: text("model"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [primaryKey({ columns: [t.matchId, t.seq] })]);

export const inningsSummaries = pgTable("innings_summaries", {
  matchId: text("match_id").notNull().references(() => matches.id),
  run: integer("run").notNull(),
  innings: integer("innings").notNull(),
  summary: jsonb("summary").$type<InningsSummary>().notNull()
}, (t) => [primaryKey({ columns: [t.matchId, t.run, t.innings] })]);

export const outbox = pgTable("outbox", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  matchId: text("match_id").notNull().references(() => matches.id),
  event: jsonb("event").$type<{ type: "ball"; seq: number } | RoomEvent>().notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  lease: uuid("lease")
}, (t) => [index().on(t.availableAt, t.id)]);

export const jobKind = pgEnum("job_kind", ["commentary", "summary", "settle", "wicket"]);
export const jobs = pgTable("jobs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  matchId: text("match_id").notNull().references(() => matches.id),
  kind: jobKind("kind").notNull(),
  entity: text("entity").notNull(),
  seq: bigint("seq", { mode: "number" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  lease: uuid("lease"),
  failedAt: timestamp("failed_at", { withTimezone: true })
}, (t) => [unique().on(t.matchId, t.kind, t.entity), index().on(t.kind, t.failedAt, t.availableAt, t.id)]);

export const simulationAudit = pgTable("simulation_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  matchId: text("match_id").notNull().references(() => matches.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  seq: bigint("seq", { mode: "number" }).notNull(),
  key: text("key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [unique().on(t.matchId, t.userId, t.key)]);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  matchId: text("match_id").notNull().references(() => matches.id),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [unique().on(t.matchId, t.endpoint), index().on(t.matchId, t.createdAt)]);

export const pushReceipts = pgTable("push_receipts", {
  subscriptionId: uuid("subscription_id").notNull().references(() => pushSubscriptions.id, { onDelete: "cascade" }),
  seq: bigint("seq", { mode: "number" }).notNull()
}, (t) => [primaryKey({ columns: [t.subscriptionId, t.seq] })]);
