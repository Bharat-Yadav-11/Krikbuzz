import { setTimeout as sleep } from "node:timers/promises";
import { geminiConfigured, inningsHighlights } from "@krikbuzz/ai";
import { ballChannel, roomChannel, trustedPushEndpoint, type BallEvent } from "@krikbuzz/contracts";
import { openDatabase, type WorkItem, type WorkKind } from "@krikbuzz/db";
import { Redis } from "ioredis";
import webPush from "web-push";
import { createCommentator } from "./commentary.js";

const mode = process.argv[2] ?? "all";
if (!["all", "core", "ai"].includes(mode)) throw new Error("Worker mode must be all, core, or ai");
const { DATABASE_URL, REDIS_URL, REALTIME_NAMESPACE = "krikbuzz" } = process.env;
if (!DATABASE_URL || !REDIS_URL) throw new Error("DATABASE_URL and REDIS_URL are required");
if (mode !== "core" && process.env.NODE_ENV === "production" && !geminiConfigured()) {
  throw new Error("GEMINI_API_KEY is required for the production AI worker");
}

const db = openDatabase(DATABASE_URL);
db.onIdleError(() => console.warn("Worker database connection unavailable"));
const redis = new Redis(REDIS_URL, { lazyConnect: true, enableOfflineQueue: false, commandTimeout: 1_000, connectTimeout: 2_000 });
const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
const vapid = VAPID_SUBJECT && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY
  ? { subject: VAPID_SUBJECT, publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY } : undefined;
const comment = mode === "core" ? undefined : createCommentator(redis, REALTIME_NAMESPACE);
redis.on("error", () => console.warn("Worker Redis connection unavailable"));
void redis.connect().catch(() => undefined);

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

async function runLoop(label: string, work: () => Promise<number>) {
  while (!stop.signal.aborted) {
    let delay: number;
    try {
      delay = await work();
    } catch (error) {
      console.warn(`${label} will retry`, { type: error instanceof Error ? error.name : "Unknown" });
      delay = 1_000;
    }
    await sleep(delay, undefined, { signal: stop.signal }).catch(() => undefined);
  }
}

async function tick() {
  const result = await db.live.append("demo");
  if ("nextDue" in result) return Math.max(30, result.nextDue.getTime() - Date.now());
  throw new Error("The demo match is unavailable");
}

async function relay() {
  if (redis.status !== "ready") return 500;
  const records = await db.jobs.claimNotifications();
  await Promise.all(records.map(async ({ id, matchId, event, lease }) => {
    if (!lease) return;
    const channel = event.type === "ball" ? ballChannel(REALTIME_NAMESPACE, matchId) : roomChannel(REALTIME_NAMESPACE, matchId);
    await redis.publish(channel, JSON.stringify(event));
    await db.jobs.acknowledgeNotification(id, lease);
  }));
  return records.length === 32 ? 10 : 75;
}

async function processJob(job: WorkItem) {
  // Read up to a full over plus the preceding ball, bounded by the delivery being called.
  const recent = job.kind === "commentary"
    ? await db.live.balls(job.matchId, Math.max(0, job.seq - 8), job.seq, 8) : [];
  const ball = job.kind === "commentary" ? recent.pop() : await db.engagement.ball(job.matchId, job.seq);
  if (!ball || ball.seq !== job.seq) {
    await db.jobs.fail(job);
    return;
  }
  if (job.kind === "settle") {
    await db.jobs.settle(job, ball);
  } else if (job.kind === "wicket") {
    await pushWicket(job, ball);
  } else if (job.kind === "summary") {
    const balls = await db.live.innings(job.matchId, ball.run, ball.innings);
    const highlights = await inningsHighlights(balls);
    if (highlights) await db.jobs.saveSummary(job, { run: ball.run, innings: ball.innings, highlights });
    else await db.jobs.fail(job);
  } else {
    if (!comment) throw new Error("The core worker cannot handle commentary");
    const { text, model, retryAfter } = await comment(job.matchId, ball, job.attempts, recent);
    await db.jobs.saveComment(job, { seq: ball.seq, text, generated: Boolean(model) }, model, retryAfter);
  }
}

async function pushWicket(job: WorkItem, ball: BallEvent) {
  if (!vapid) { await db.jobs.complete(job); return; }
  const batch = await db.push.pending(job.matchId, job.seq, new Date(ball.recordedAt), 12);
  const body = `${ball.batter} is out. ${ball.score.battingTeam} are ${ball.score.runs}/${ball.score.wickets}.`;
  const payload = JSON.stringify({ matchId: job.matchId, seq: ball.seq, body });
  const results = await Promise.allSettled(batch.map(async (subscription) => {
    if (!trustedPushEndpoint(subscription.endpoint)) { await db.push.removeExpired(subscription.id); return; }
    if (!await db.push.isActive(subscription.id)) return;
    try {
      await webPush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload, { vapidDetails: vapid, TTL: 60, timeout: 3_000 });
    } catch (error) {
      const status = error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
      if (status === 404 || status === 410) { await db.push.removeExpired(subscription.id); return; }
      throw error;
    }
    await db.push.acknowledge(subscription.id, job.seq);
  }));
  if (results.some((result) => result.status === "rejected")) throw new Error("Wicket notifications will retry");
  if (batch.length === 12) await db.jobs.defer(job, 100);
  else await db.jobs.complete(job);
}

function processJobs(kind: WorkKind, concurrency: number) {
  return async () => {
    const batch = await db.jobs.claim(kind, concurrency);
    await Promise.all(batch.map(async (job) => {
      try {
        await processJob(job);
      } catch (error) {
        console.warn(`${kind} job will retry`, { id: job.id, type: error instanceof Error ? error.name : "Unknown" });
        if (job.attempts >= 8) await db.jobs.fail(job);
        else await db.jobs.defer(job, Math.min(60_000, 1_000 * 2 ** job.attempts));
      }
    }));
    return batch.length ? 10 : 150;
  };
}

try {
  const loops: Promise<void>[] = [];
  if (mode !== "ai") loops.push(runLoop("Simulator", tick), runLoop("Relay", relay), runLoop("Settlement", processJobs("settle", 2)));
  if (mode !== "core") loops.push(runLoop("Commentary", processJobs("commentary", 4)), runLoop("Innings summary", processJobs("summary", 1)),
    runLoop("Wicket notifications", processJobs("wicket", 1)));
  console.log(`Krikbuzz ${mode} worker is running`);
  await Promise.all(loops);
} finally {
  redis.disconnect();
  await db.close();
}
