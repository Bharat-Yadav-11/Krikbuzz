CREATE TYPE "public"."job_kind" AS ENUM('commentary', 'summary', 'settle');--> statement-breakpoint
CREATE TYPE "public"."over_status" AS ENUM('open', 'locked', 'complete', 'void');--> statement-breakpoint
CREATE TYPE "public"."prediction_bucket" AS ENUM('0-5', '6-10', '11+');--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"match_id" text NOT NULL,
	"seq" bigint NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"text" text NOT NULL,
	"moderator" text NOT NULL,
	"idempotency_key" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_match_id_seq_pk" PRIMARY KEY("match_id","seq"),
	CONSTRAINT "chat_messages_match_id_user_id_idempotency_key_unique" UNIQUE("match_id","user_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "chat_rooms" (
	"match_id" text PRIMARY KEY NOT NULL,
	"head" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_commentary" (
	"match_id" text NOT NULL,
	"seq" bigint NOT NULL,
	"comment" jsonb NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_commentary_match_id_seq_pk" PRIMARY KEY("match_id","seq")
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"match_id" text NOT NULL,
	"seq" bigint NOT NULL,
	"run" integer NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"event" jsonb NOT NULL,
	CONSTRAINT "deliveries_match_id_seq_pk" PRIMARY KEY("match_id","seq")
);
--> statement-breakpoint
CREATE TABLE "innings_summaries" (
	"match_id" text NOT NULL,
	"run" integer NOT NULL,
	"innings" integer NOT NULL,
	"summary" jsonb NOT NULL,
	CONSTRAINT "innings_summaries_match_id_run_innings_pk" PRIMARY KEY("match_id","run","innings")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"kind" "job_kind" NOT NULL,
	"entity" text NOT NULL,
	"seq" bigint NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid,
	"failed_at" timestamp with time zone,
	CONSTRAINT "jobs_match_id_kind_entity_unique" UNIQUE("match_id","kind","entity")
);
--> statement-breakpoint
CREATE TABLE "match_runs" (
	"match_id" text NOT NULL,
	"run" integer NOT NULL,
	"state" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_runs_match_id_run_pk" PRIMARY KEY("match_id","run")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"event" jsonb NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid
);
--> statement-breakpoint
CREATE TABLE "overs" (
	"match_id" text NOT NULL,
	"run" integer NOT NULL,
	"innings" integer NOT NULL,
	"number" integer NOT NULL,
	"status" "over_status" NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	"settled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "overs_match_id_run_innings_number_pk" PRIMARY KEY("match_id","run","innings","number")
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"match_id" text NOT NULL,
	"run" integer NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"bucket" "prediction_bucket" NOT NULL,
	"points" integer,
	CONSTRAINT "predictions_match_id_run_innings_over_user_id_pk" PRIMARY KEY("match_id","run","innings","over","user_id")
);
--> statement-breakpoint
CREATE TABLE "simulation_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "simulation_audit_match_id_user_id_key_unique" UNIQUE("match_id","user_id","key")
);
--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "head" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "current_run" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_chat_rooms_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."chat_rooms"("match_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_rooms" ADD CONSTRAINT "chat_rooms_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_commentary" ADD CONSTRAINT "delivery_commentary_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_runs" ADD CONSTRAINT "match_runs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overs" ADD CONSTRAINT "overs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_audit" ADD CONSTRAINT "simulation_audit_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_audit" ADD CONSTRAINT "simulation_audit_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deliveries_match_id_run_innings_seq_index" ON "deliveries" USING btree ("match_id","run","innings","seq");--> statement-breakpoint
CREATE INDEX "jobs_kind_failed_at_available_at_id_index" ON "jobs" USING btree ("kind","failed_at","available_at","id");--> statement-breakpoint
CREATE INDEX "outbox_available_at_id_index" ON "outbox" USING btree ("available_at","id");
--> statement-breakpoint
INSERT INTO "overs" ("match_id", "run", "innings", "number", "status") VALUES ('demo', 1, 1, 1, 'open');
