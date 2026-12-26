import { Readable } from "node:stream";
import { askMatch, moderate } from "@krikbuzz/ai";
import { containsProfanity, predictionBuckets, trustedPushEndpoint, type PredictionBucket } from "@krikbuzz/contracts";
import { demoTeams } from "@krikbuzz/cricket";
import type { AuthStore, EngagementStore, MatchStore, PushStore } from "@krikbuzz/db";
import type { FastifyPluginAsync, FastifyReply } from "fastify";

import { authorize } from "../auth/session.js";
import type { CheckRateLimit } from "../auth/rate-limit.js";
import { matchIdPattern, parseCursor, replayBalls } from "./replay.js";
import { toScorecard } from "./scorecard.js";

type Params = { id: string };
type Query = { offset?: string; scope?: string; since?: string; run?: string };
type Options = { store: MatchStore; fan: EngagementStore; auth: AuthStore; push: PushStore;
  limitChat: (userId: string) => Promise<number>; checkRateLimit: CheckRateLimit };

const inputSchema = (field: string, maxLength: number) => ({ body: { type: "object", additionalProperties: false,
  required: [field], properties: { [field]: { type: "string", minLength: 1, maxLength } } } });

function positive(value?: string) {
  const run = value === undefined ? undefined : parseCursor(value);
  return run !== undefined && run <= 2_147_483_647 ? run : undefined;
}

function rateLimited(reply: FastifyReply, cooldown: number) {
  return reply.header("Retry-After", cooldown).code(429).send({ error: "RATE_LIMITED" });
}

export const matchRoutes: FastifyPluginAsync<Options> = async (app, { store, fan, auth, push, limitChat, checkRateLimit }) => {
  let activeReplays = 0;
  let moderationRequests = 0;
  let askRequests = 0;
  let failures = 0;
  let moderationPause = 0;

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { id } = request.params as Params;
    const key = request.headers["idempotency-key"];
    if (!matchIdPattern.test(id) || (key !== undefined && (typeof key !== "string" || !/^[\w.-]{1,120}$/.test(key)))) {
      return reply.code(400).send({ error: "INVALID_REQUEST" });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: "INVALID_REQUEST" });
    }
    request.log.error({ type: error instanceof Error ? error.name : "Unknown" }, "Match request failed");
    return reply.code(503).send({ error: "MATCH_UNAVAILABLE" });
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/balls", async (request, reply) => {
    const { id } = request.params;
    const since = parseCursor(request.query.since);
    if (since === undefined) return reply.code(400).send({ error: "INVALID_CURSOR" });
    if (activeReplays >= 12) return reply.code(503).send({ error: "REPLAY_BUSY" });
    activeReplays++;
    let released = false;
    const release = () => { if (!released) { released = true; activeReplays--; } };
    reply.raw.once("close", release);
    try {
      const head = await store.head(id);
      if (head === undefined) { release(); return reply.code(404).send({ error: "MATCH_NOT_FOUND" }); }
      return reply.type("application/json").send(Readable.from((async function* () {
        try {
          yield '{"balls":[';
          let first = true;
          for await (const ball of replayBalls(store, id, since, head)) {
            yield (first ? "" : ",") + JSON.stringify(ball);
            first = false;
          }
          yield "]}";
        } finally {
          release();
        }
      })()));
    } catch (error) {
      release();
      throw error;
    }
  });

  app.get<{ Params: Params }>("/:id/snapshot", async (request, reply) => {
    const snapshot = await store.snapshot(request.params.id);
    return snapshot ?? reply.code(404).send({ error: "MATCH_NOT_FOUND" });
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/scorecard", async (request, reply) => {
    const { id } = request.params;
    const snapshot = await store.snapshot(id);
    if (!snapshot) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const run = request.query.run === undefined ? snapshot.score?.run ?? 0 : positive(request.query.run);
    if (run === undefined) return reply.code(400).send({ error: "INVALID_RUN" });
    const balls = await store.innings(id, run);
    const summaries = await fan.summaries(id, run);
    return { run, innings: toScorecard(balls.filter((ball) => ball.seq <= snapshot.head)), summaries };
  });

  app.post<{ Params: Params }>("/:id/simulate", async (request, reply) => {
    const admin = await authorize(auth, request, reply, "admin");
    if (!admin) return reply;
    const result = await store.append(request.params.id, { actorId: admin.id, key: request.headers["idempotency-key"] as string | undefined });
    if (result.status === "appended") return { ball: result.event };
    if (result.status === "forbidden") return reply.code(403).send({ error: "FORBIDDEN" });
    if (result.status === "missing") return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    return reply.code(409).send({ error: "SIMULATOR_UNAVAILABLE" });
  });

  app.post<{ Params: Params; Body: { innings: number; over: number; bucket: PredictionBucket } }>("/:id/predictions", {
    bodyLimit: 4_096,
    schema: { body: { type: "object", additionalProperties: false, required: ["innings", "over", "bucket"], properties: {
      innings: { type: "integer", minimum: 1, maximum: 2 }, over: { type: "integer", minimum: 1, maximum: 20 },
      bucket: { type: "string", enum: predictionBuckets }
    } } }
  }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    const header = request.headers["x-match-run"];
    const run = typeof header === "string" ? positive(header) : undefined;
    if (header !== undefined && !run) return reply.code(400).send({ error: "INVALID_RUN" });
    const result = await fan.predict(request.params.id, user.id, request.body, run);
    if ("prediction" in result) return reply.code(result.status === "created" ? 201 : 200).send({ prediction: result.prediction });
    if (result.status === "missing") return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    return reply.code(409).send({ error: result.status === "duplicate" ? "ALREADY_PREDICTED" : "PREDICTION_LOCKED" });
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/predictions", async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    const snapshot = await store.snapshot(request.params.id);
    if (!snapshot) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    if (request.query.scope === "all") {
      const offset = parseCursor(request.query.offset ?? "0");
      if (offset === undefined || offset > 2_147_483_647) return reply.code(400).send({ error: "INVALID_OFFSET" });
      const rows = await fan.predictionHistory(request.params.id, user.id, undefined, offset);
      return { predictions: rows.slice(0, 20), more: rows.length > 20 };
    }
    const run = request.query.run === undefined ? snapshot.predictionTarget?.run ?? snapshot.score?.run ?? 1 : positive(request.query.run);
    if (!run) return reply.code(400).send({ error: "INVALID_RUN" });
    return { predictions: await fan.predictionHistory(request.params.id, user.id, run) };
  });

  app.get<{ Params: Params & { userId: string }; Querystring: Query }>("/:id/leaderboard/:userId", async (request, reply) => {
    const { id, userId } = request.params;
    const offset = parseCursor(request.query.offset ?? "0");
    if (offset === undefined || offset > 2_147_483_647) return reply.code(400).send({ error: "INVALID_OFFSET" });
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)) {
      return reply.code(400).send({ error: "INVALID_USER" });
    }
    const rows = await fan.predictionHistory(id, userId, undefined, offset, true);
    return { predictions: rows.slice(0, 20), more: rows.length > 20 };
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/leaderboard", async (request, reply) => {
    const { id } = request.params;
    const run = positive(request.query.run);
    if (request.query.run !== undefined && !run) return reply.code(400).send({ error: "INVALID_RUN" });
    const leaderboard = await fan.leaderboard(id, run);
    return leaderboard ?? reply.code(404).send({ error: "MATCH_NOT_FOUND" });
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/chat", async (request, reply) => {
    const since = request.query.since === undefined ? undefined : parseCursor(request.query.since);
    if (request.query.since !== undefined && since === undefined) return reply.code(400).send({ error: "INVALID_CURSOR" });
    if (await store.head(request.params.id) === undefined) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const messages = await fan.chat(request.params.id, since);
    return { messages: messages.filter((message) => !containsProfanity(message.text)) };
  });

  app.post<{ Params: Params; Body: { text: string } }>("/:id/chat", { bodyLimit: 4_096, schema: inputSchema("text", 400) }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    if (await store.head(request.params.id) === undefined) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const text = request.body.text.trim();
    if (!text) return reply.code(400).send({ error: "INVALID_REQUEST" });
    const cooldown = await limitChat(user.id);
    if (cooldown) return rateLimited(reply, cooldown);
    if (containsProfanity(text)) return reply.code(422).send({ error: "MESSAGE_REJECTED" });
    if (moderationRequests >= 20 || Date.now() < moderationPause) return reply.code(503).send({ error: "MODERATION_UNAVAILABLE" });
    moderationRequests++;
    try {
      const result = await moderate(text).catch(() => null);
      if (!result) {
        if (++failures >= 3) moderationPause = Date.now() + 5_000;
        return reply.code(503).send({ error: "MODERATION_UNAVAILABLE" });
      }
      failures = 0;
      if (result.rejected) return reply.code(422).send({ error: "MESSAGE_REJECTED" });
      const created = await fan.appendChat(request.params.id, user, text, result.model, request.headers["idempotency-key"] as string | undefined);
      return created.conflict ? reply.code(409).send({ error: "IDEMPOTENCY_CONFLICT" }) : reply.code(201).send({ message: created.message });
    } finally {
      moderationRequests--;
    }
  });

  app.get<{ Params: Params; Querystring: Query }>("/:id/commentary", async (request, reply) => {
    const since = parseCursor(request.query.since);
    if (since === undefined) return reply.code(400).send({ error: "INVALID_CURSOR" });
    if (await store.head(request.params.id) === undefined) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    return { comments: await fan.commentary(request.params.id, since) };
  });

  app.post<{ Params: Params; Body: { question: string } }>("/:id/ask", { bodyLimit: 4_096, schema: inputSchema("question", 300) }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    const snapshot = await store.snapshot(request.params.id);
    if (!snapshot) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const question = request.body.question.trim();
    if (!question) return reply.code(400).send({ error: "INVALID_REQUEST" });
    const cooldown = await checkRateLimit("ask-user", user.id, 10, 60);
    if (cooldown) return rateLimited(reply, cooldown);
    if (askRequests >= 12) return reply.code(503).send({ error: "ASK_BUSY" });
    askRequests++;
    try {
      const balls = snapshot.score ? await store.innings(request.params.id, snapshot.score.run) : [];
      return askMatch(question, {
        scorecard: toScorecard(balls.filter((ball) => ball.seq <= snapshot.head)),
        teams: snapshot.match.id === "demo" && snapshot.match.simulated ? demoTeams : [],
        asOfSeq: snapshot.head
      });
    } finally {
      askRequests--;
    }
  });

  app.get<{ Params: Params }>("/:id/push", async (_request, reply) => {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    if (!publicKey) return reply.code(503).send({ error: "PUSH_UNAVAILABLE" });
    return { publicKey };
  });

  app.post<{ Params: Params; Body: { endpoint: string; keys: { p256dh: string; auth: string } } }>("/:id/push", {
    bodyLimit: 4_096,
    schema: { body: { type: "object", required: ["endpoint", "keys"], additionalProperties: false, properties: {
      endpoint: { type: "string", maxLength: 2_000 }, keys: { type: "object", required: ["p256dh", "auth"],
        additionalProperties: false, properties: { p256dh: { type: "string", pattern: "^[A-Za-z0-9_-]{87}$" }, auth: { type: "string", pattern: "^[A-Za-z0-9_-]{22}$" } } }
    } } }
  }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    if (!process.env.VAPID_PUBLIC_KEY) return reply.code(503).send({ error: "PUSH_UNAVAILABLE" });
    if (!trustedPushEndpoint(request.body.endpoint)) return reply.code(400).send({ error: "INVALID_PUSH_ENDPOINT" });
    const cooldown = await checkRateLimit("push-user", user.id, 20, 60);
    if (cooldown) return rateLimited(reply, cooldown);
    if (await store.head(request.params.id) === undefined) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const stored = await push.subscribe(request.params.id, user.id, request.body.endpoint, request.body.keys);
    return stored ? reply.code(204).send() : reply.code(409).send({ error: "PUSH_SUBSCRIPTION_IN_USE" });
  });

  app.post<{ Params: Params; Body: { endpoint: string } }>("/:id/push/status", { bodyLimit: 4_096, schema: inputSchema("endpoint", 2_000) }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    const enabled = await push.subscribed(request.params.id, user.id, request.body.endpoint);
    return reply.header("Cache-Control", "private, no-store").send({ enabled });
  });

  app.delete<{ Params: Params; Body: { endpoint: string } }>("/:id/push", { bodyLimit: 4_096, schema: inputSchema("endpoint", 2_000) }, async (request, reply) => {
    const user = await authorize(auth, request, reply);
    if (!user) return reply;
    const unused = await push.unsubscribe(request.params.id, user.id, request.body.endpoint);
    if (unused) reply.header("X-Push-Endpoint-Idle", "1");
    return reply.code(204).send();
  });
};
