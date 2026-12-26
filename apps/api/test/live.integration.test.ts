import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { broadcastCall, commentaryFor, inningsHighlights } from "@krikbuzz/ai";
import { audienceKey } from "@krikbuzz/contracts";
import { ballChannel, roomChannel, type AuthResponse, type BallEvent, type MatchSnapshot, type RoomEvent } from "@krikbuzz/contracts";
import { openDatabase } from "@krikbuzz/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { createApp } from "../src/app.js";
import { authRoutes } from "../src/auth/routes.js";
import { chatRateLimit } from "../src/live/chat-rate.js";
import { registerHub } from "../src/live/hub.js";
import { matchRoutes } from "../src/live/routes.js";

const databaseUrl = process.env.MATCH_TEST_DATABASE_URL;
const redisUrl = process.env.AUTH_TEST_REDIS_URL;
const base = "/api/matches/demo";
const testPassword = "Krikbuzz7!";

function client<T>(origin: string, path: string) {
  const socket = new WebSocket(origin.replace("http:", "ws:") + path);
  const frames: { value: T; arrived: number }[] = [];
  socket.on("message", (message) => frames.push({ value: JSON.parse(message.toString()) as T, arrived: Date.now() }));
  const ready = new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  socket.on("error", () => socket.terminate());
  return { socket, frames, ready };
}

function geminiReply(verdict: object, finishReason = "STOP") {
  return { candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(verdict) }] } }] };
}

async function until(predicate: () => boolean, timeout = 1_200) {
  const deadline = Date.now() + timeout;
  while (!predicate() && Date.now() < deadline) await sleep(10);
  expect(predicate()).toBe(true);
}

if (databaseUrl && redisUrl) {
  describe("live match modules with PostgreSQL and Valkey", () => {
    const db = openDatabase(databaseUrl);
    const redis = new Redis(redisUrl, { lazyConnect: true });
    const namespace = `test-${randomUUID()}`;
    const apps = [createApp(db), createApp(db)];
    const sut = apps[0]!;
    const origins: string[] = [];
    const sockets: WebSocket[] = [];
    const fakeProvider = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      response.setHeader("content-type", "application/json");
      if (!request.url?.match(/^\/v1beta\/models\/[^/]+:generateContent$/) || request.headers["x-goog-api-key"] !== "test-provider") {
        response.writeHead(400).end();
        return;
      }
      const properties = body.generationConfig.responseJsonSchema.properties;
      if (properties.rejected) {
        const { message } = JSON.parse(body.contents[0].parts[0].text);
        if (message === "Approved message 0" && request.url?.includes("/test-primary:generateContent")) {
          response.writeHead(429).end();
          return;
        }
        switch (message) {
          case "Blocked prompt": response.end(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } })); return;
          case "Blocked candidate": response.end(JSON.stringify({ candidates: [{ finishReason: "SAFETY" }] })); return;
          case "Invalid verdict": response.end(JSON.stringify(geminiReply({ rejected: "false" }))); return;
          case "Incomplete verdict": response.end(JSON.stringify(geminiReply({ rejected: false }, "MAX_TOKENS"))); return;
          case "Quota exhausted": response.writeHead(429).end(); return;
          default: response.end(JSON.stringify(geminiReply({ rejected: message === "Test rejection" }))); return;
        }
      }
      const { question, evidence } = JSON.parse(body.contents[0].parts[0].text);
      const plan = properties.aside ? { aside: "The skipper might want a quiet word." }
        : properties.indices ? { indices: [0, 1, 2] }
          : { factIds: question?.includes("runs") ? evidence.filter((fact: { stat: string }) => fact.stat === "team-runs").map((fact: { id: number }) => fact.id) : [],
            style: "direct" };
      response.end(JSON.stringify(geminiReply(plan)));
    });
    const providerKeys = ["GEMINI_API_KEY", "GEMINI_API_ORIGIN", "GEMINI_MODEL", "GEMINI_FALLBACK_MODELS", "VAPID_PUBLIC_KEY"] as const;
    const priorEnv = providerKeys.map((key) => process.env[key]);
    const session = (token: string) => ({ authorization: `Bearer ${token}` });
    let admin: AuthResponse;
    let fan: AuthResponse;

    async function register() {
      const payload = { email: `${randomUUID()}@example.test`, name: "Test Fan", password: testPassword };
      const response = await sut.inject({ method: "POST", url: "/api/auth/signup", payload });
      expect(response.statusCode).toBe(201);
      return response.json<AuthResponse>();
    }

    async function simulate(key?: string) {
      const headers: Record<string, string> = session(admin.token);
      if (key) headers["idempotency-key"] = key;
      const response = await sut.inject({ method: "POST", url: `${base}/simulate`, headers });
      expect(response.statusCode).toBe(200);
      return response.json<{ ball: BallEvent }>().ball;
    }

    async function relay() {
      for (const row of await db.jobs.claimNotifications(100)) {
        const channel = row.event.type === "ball" ? ballChannel(namespace, row.matchId) : roomChannel(namespace, row.matchId);
        await redis.publish(channel, JSON.stringify(row.event));
        if (row.lease) await db.jobs.acknowledgeNotification(row.id, row.lease);
      }
    }

    beforeAll(async () => {
      expect(await db.live.head("demo")).toBe(0);
      await redis.connect();
      await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", resolve));
      const address = fakeProvider.address();
      if (typeof address !== "object" || !address) throw new Error("Test provider failed to listen");
      process.env.GEMINI_API_KEY = "test-provider";
      process.env.GEMINI_API_ORIGIN = `http://127.0.0.1:${address.port}`;
      process.env.GEMINI_MODEL = "test-primary";
      process.env.GEMINI_FALLBACK_MODELS = "test-fallback";
      process.env.VAPID_PUBLIC_KEY = "test-public-key";
      for (const app of apps) {
        app.register(authRoutes, { prefix: "/api/auth", store: db.auth, checkRateLimit: async () => 0, origins: new Set<string>(), secureCookies: false });
        app.register(matchRoutes, { prefix: "/api/matches", store: db.live, fan: db.engagement, auth: db.auth, push: db.push,
          limitChat: chatRateLimit(redis, namespace), checkRateLimit: async () => 0 });
        registerHub(app, db.live, redis, namespace, new Set());
        origins.push(await app.listen({ host: "127.0.0.1", port: 0 }));
      }
      fan = await register();
      const account = await register();
      await db.auth.setRole(account.user.email, "admin");
      const login = await sut.inject({ method: "POST", url: "/api/auth/login", payload: { email: account.user.email, password: testPassword } });
      admin = login.json<AuthResponse>();
    }, 10_000);

    afterAll(async () => {
      for (const socket of sockets) socket.terminate();
      await Promise.all(apps.map((app) => app.close()));
      fakeProvider.closeAllConnections();
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
      redis.disconnect();
      await db.close();
      providerKeys.forEach((key, index) => { if (priorEnv[index] === undefined) delete process.env[key]; else process.env[key] = priorEnv[index]; });
    });

    it("tracks visible feed viewers independently on each hub and ignores auxiliary sockets", async () => {
      const key = audienceKey(namespace, "demo");
      const count = () => redis.zcount(key, `(${Date.now()}`, "+inf");
      const first = client(origins[0]!, "/ws?matchId=demo&since=0&hidden=1");
      const second = client(origins[1]!, "/ws?matchId=demo&since=0");
      const auxiliary = client(origins[0]!, "/ws/room?matchId=demo");
      sockets.push(first.socket, second.socket, auxiliary.socket);
      await Promise.all([first.ready, second.ready, auxiliary.ready]);
      expect(await count()).toBe(0);
      second.socket.send("visible");
      await expect.poll(count).toBe(1);
      first.socket.send("visible");
      await expect.poll(count).toBe(2);
      expect(await redis.ttl(key)).toBeGreaterThan(0);
      second.socket.close();
      first.socket.send("hidden");
      await expect.poll(count).toBe(2);
      const expires = await redis.zrange(key, 0, -1, "WITHSCORES");
      expect(Number(expires[1])).toBeLessThanOrEqual(Date.now() + 10_000);
      await expect.poll(count, { timeout: 12_000 }).toBe(0);
      first.socket.send("visible");
      await expect.poll(count).toBe(1);
      first.socket.close();
      auxiliary.socket.close();
    }, 15_000);

    it("locks predictions on first delivery, settles once, gates admin and delivers the feed to 50 clients on two hubs", async () => {
      expect((await sut.inject({ method: "POST", url: `${base}/simulate`, headers: session(fan.token) })).statusCode).toBe(403);
      const prediction = { method: "POST" as const, url: `${base}/predictions`, headers: session(fan.token),
        payload: { innings: 1, over: 1, bucket: "0-5" } };
      const committed = await Promise.all([sut.inject(prediction), sut.inject(prediction)]);
      expect(committed.map((response) => response.statusCode).sort()).toEqual([200, 201]);
      expect((await sut.inject({ ...prediction, payload: { ...prediction.payload, bucket: "11+" } })).statusCode).toBe(409);

      const viewers = Array.from({ length: 50 }, (_, index) => client<BallEvent>(origins[index % 2]!, "/ws?matchId=demo&since=0"));
      sockets.push(...viewers.map((viewer) => viewer.socket));
      await Promise.all(viewers.map((viewer) => viewer.ready));
      const start = Date.now();
      const first = await simulate("one-delivery");
      expect(first.seq).toBe(1);
      await relay();
      await until(() => viewers.every((viewer) => viewer.frames.length === 1));
      expect(Math.max(...viewers.map((viewer) => viewer.frames[0]!.arrived - start))).toBeLessThan(1_000);
      expect(viewers.every((viewer) => viewer.frames[0]!.value.seq === 1)).toBe(true);
      expect((await simulate("one-delivery")).seq).toBe(first.seq);

      const other = await register();
      expect((await sut.inject({ ...prediction, headers: session(other.token) })).statusCode).toBe(409);
      let ball = await simulate();
      await until(() => viewers.every((viewer) => viewer.frames.some(({ value }) => value.seq === ball.seq)));
      const lastSeen = ball.seq;
      viewers[0]!.socket.terminate();
      for (let count = 0; ball.score.legalBalls < 6 && count < 15; count++) ball = await simulate();
      expect(ball.score.legalBalls).toBe(6);
      const reconnect = client<BallEvent>(origins[1]!, `/ws?matchId=demo&since=${lastSeen}`);
      sockets.push(reconnect.socket);
      await reconnect.ready;
      const next = await simulate();
      await relay();
      await until(() => reconnect.frames.length === next.seq - lastSeen);
      expect(reconnect.frames.map((frame) => frame.value.seq)).toEqual(Array.from({ length: next.seq - lastSeen }, (_, index) => lastSeen + index + 1));

      const stored = await sut.inject(`${base}/balls?since=${lastSeen}`);
      expect(stored.json<{ balls: BallEvent[] }>().balls.map((event) => event.seq)).toEqual(reconnect.frames.map((frame) => frame.value.seq));
      const snapshot = (await sut.inject(`${base}/snapshot`)).json<MatchSnapshot>();
      expect(snapshot.head).toBe(next.seq);
      expect(snapshot.score).toEqual(next.score);
      const [job] = await db.jobs.claim("settle");
      if (!job) throw new Error("Settlement work was not persisted");
      await db.jobs.settle(job, ball);
      await db.jobs.settle(job, ball);
      const rank = (await sut.inject(`${base}/leaderboard`)).json<{ leaderboard: { points: number }[] }>();
      expect(rank.leaderboard).toHaveLength(1);
      expect(rank.leaderboard[0]?.points).toBe(ball.score.runs <= 5 ? 10 : ball.score.runs <= 10 ? 3 : 0);
      const leader = (await sut.inject(`${base}/leaderboard`)).json().leaderboard[0];
      const detail = (await sut.inject(`${base}/leaderboard/${leader.userId}`)).json();
      expect(detail.predictions).toEqual([expect.objectContaining({
        run: ball.run, innings: 1, over: 1, bucket: "0-5", runs: ball.score.runs, points: leader.points
      })]);
      expect(detail.more).toBe(false);
      expect((await sut.inject(`${base}/leaderboard/invalid`)).statusCode).toBe(400);
    }, 15_000);

    it("moderates and fans out chat, limits attempts, and grounds Ask and commentary", async () => {
      const viewer = client<RoomEvent>(origins[1]!, "/ws/room?matchId=demo");
      sockets.push(viewer.socket);
      await viewer.ready;
      await sleep(100);
      const request = { method: "POST" as const, url: `${base}/chat`, headers: session(fan.token) };
      expect((await sut.inject({ ...request, payload: { text: "Test rejection" } })).statusCode).toBe(422);
      for (let index = 0; index < 4; index++) {
        expect((await sut.inject({ ...request, payload: { text: `Approved message ${index}` } })).statusCode).toBe(201);
      }
      expect((await sut.inject({ ...request, payload: { text: "Too many" } })).statusCode).toBe(429);
      await relay();
      await until(() => viewer.frames.filter(({ value }) => value.type === "chat").length === 4);
      expect((await sut.inject(`${base}/chat`)).json().messages).toHaveLength(4);

      const snapshot = (await sut.inject(`${base}/snapshot`)).json<MatchSnapshot>();
      const ask = { method: "POST" as const, url: `${base}/ask`, headers: session(fan.token) };
      const answer = (await sut.inject({ ...ask, payload: { question: "How many runs has the batting team scored?" } })).json();
      expect(answer.answer).toContain(`${snapshot.score?.runs} runs`);
      expect(answer.asOfSeq).toBe(snapshot.head);
      expect((await sut.inject({ ...ask, payload: { question: "What is the stadium capacity?" } })).json().answer).toContain("isn’t available");
      const [job] = await db.jobs.claim("commentary");
      if (!job) throw new Error("Commentary work was not persisted");
      const ball = await db.engagement.ball(job.matchId, job.seq);
      if (!ball) throw new Error("Delivery was not persisted");
      const line = await commentaryFor(ball);
      expect(line.text).toBe(`${broadcastCall(ball).lead} The skipper might want a quiet word.`);
      expect(line.model).toBe("test-fallback");
      await db.jobs.saveComment(job, { seq: ball.seq, text: "Dot ball.", generated: false }, null, 0);
      const retry = (await db.jobs.claim("commentary", 20)).find((item) => item.id === job.id);
      if (!retry) throw new Error("Commentary retry was lost");
      await db.jobs.saveComment(retry, { seq: ball.seq, text: line.text, generated: true }, line.model);
      await db.jobs.saveComment(job, { seq: ball.seq, text: "Stale response", generated: false }, null);
      expect((await sut.inject(`${base}/commentary`)).json().comments).toContainEqual({ seq: ball.seq, text: line.text, generated: true });
      expect(await inningsHighlights(snapshot.balls)).toHaveLength(3);
    }, 15_000);

    it("rejects profanity before persistence even if the classifier would approve it", async () => {
      const user = await register();
      const history = (await sut.inject(`${base}/chat`)).json();
      const request = { method: "POST" as const, url: `${base}/chat`, headers: session(user.token) };
      const stored = await db.engagement.chat("demo");
      for (const text of ["Fuck", "fucking match", "wtf", "W.T.F.", "F**K"]) {
        const response = await sut.inject({ ...request, payload: { text } });
        expect(response.statusCode).toBe(422);
        expect(response.json().error).toBe("MESSAGE_REJECTED");
      }
      expect(await db.engagement.chat("demo")).toEqual(stored);
      expect((await sut.inject(`${base}/chat`)).json()).toEqual(history);
    });

    it("keeps chat unpublished when Gemini blocks or cannot classify it", async () => {
      const beforeChecks = await db.engagement.chat("demo");
      const user = await register();
      const request = { method: "POST" as const, url: `${base}/chat`, headers: session(user.token) };
      const history = (await sut.inject(`${base}/chat`)).json();
      for (const text of ["Blocked prompt", "Blocked candidate"]) {
        const response = await sut.inject({ ...request, payload: { text } });
        expect(response.statusCode).toBe(422);
        expect(response.json()).toEqual({ error: "MESSAGE_REJECTED" });
      }
      for (const text of ["Invalid verdict", "Incomplete verdict", "Quota exhausted"]) {
        const response = await sut.inject({ ...request, payload: { text } });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ error: "MODERATION_UNAVAILABLE" });
      }
      expect((await sut.inject(`${base}/chat`)).json()).toEqual(history);
      expect(await db.engagement.chat("demo")).toEqual(beforeChecks);
      const snapshot = (await sut.inject(`${base}/snapshot`)).json<MatchSnapshot>();
      const ask = { method: "POST" as const, url: `${base}/ask`, headers: session(user.token) };
      const answer = await sut.inject({ ...ask, payload: { question: "What is the current score?" } });
      expect(answer.statusCode).toBe(200);
      expect(answer.json()).toMatchObject({
        answer: expect.stringContaining(`${snapshot.score?.runs}/${snapshot.score?.wickets}`), asOfSeq: snapshot.head
      });
      const unclear = await sut.inject({ ...ask, payload: { question: "Where do things stand?" } });
      expect(unclear.json().answer).toContain("isn’t available in the match data");
      expect(await inningsHighlights(snapshot.balls)).toHaveLength(3);
    });

    it("commits one scheduled delivery when two workers attempt the same tick", async () => {
      const head = await db.live.head("demo");
      const results = await Promise.all([db.live.append("demo"), db.live.append("demo")]);
      expect(results.map(({ status }) => status).sort()).toEqual(["appended", "not-due"]);
      expect(await db.live.head("demo")).toBe(Number(head) + 1);
    });

    it("records only opt-in push endpoints from trusted providers and supports removal", async () => {
      const headers = session(fan.token);
      const keys = { p256dh: "A".repeat(87), auth: "A".repeat(22) };
      const url = `${base}/push`;
      const endpoint = `https://fcm.googleapis.com/fcm/send/test-${randomUUID()}`;
      const status = (token: string) => sut.inject({ method: "POST", url: url + "/status", headers: session(token), payload: { endpoint } });
      expect((await status(fan.token)).json()).toEqual({ enabled: false });
      expect((await sut.inject({ method: "POST", url, headers, payload: { endpoint: "http://localhost", keys } })).statusCode).toBe(400);
      expect((await sut.inject({ method: "POST", url, headers, payload: { endpoint, keys } })).statusCode).toBe(204);
      expect((await status(fan.token)).json()).toEqual({ enabled: true });
      expect((await status(admin.token)).json()).toEqual({ enabled: false });
      expect((await sut.inject({ method: "POST", url: url + "/status", payload: { endpoint } })).statusCode).toBe(401);
      expect((await sut.inject({ method: "DELETE", url, headers: session(admin.token), payload: { endpoint } })).headers["x-push-endpoint-idle"]).toBeUndefined();
      expect((await status(fan.token)).json()).toEqual({ enabled: true });
      const pending = await db.push.pending("demo", 10_000, new Date(Date.now() + 1_000), 10);
      expect(pending.some((record) => record.endpoint === endpoint)).toBe(true);
      const record = pending.find((item) => item.endpoint === endpoint)!;
      expect(await db.push.isActive(record.id)).toBe(true);
      await db.push.acknowledge(record.id, 99);
      const removed = await sut.inject({ method: "DELETE", url, headers, payload: { endpoint } });
      expect(removed.statusCode).toBe(204);
      expect(removed.headers["x-push-endpoint-idle"]).toBe("1");
      expect((await status(fan.token)).json()).toEqual({ enabled: false });
      expect(await db.push.isActive(record.id)).toBe(false);
      await db.push.acknowledge(record.id, 100);
      expect(await db.push.pending("demo", 10_000, new Date(Date.now() + 1_000), 10)).toHaveLength(0);
    });

    it("keeps settled points across game resets and exposes only settled picks", async () => {
      const before = (await sut.inject(`${base}/leaderboard`)).json().leaderboard[0];
      for (let i = 0; i < 300; i++) {
        const step = await db.live.append("demo", { actorId: admin.user.id });
        if (step.status !== "appended") throw new Error("Unable to progress fixture");
        if (step.event.run === 2) break;
      }
      const snapshot = await db.live.snapshot("demo");
      const target = snapshot?.predictionTarget;
      if (!target || target.run !== 2) throw new Error("Expected the next game to be active");
      const headers = session(fan.token);
      const saved = await sut.inject({ method: "POST", url: `${base}/predictions`, headers,
        payload: { innings: target.innings, over: target.over, bucket: "6-10" } });
      expect(saved.statusCode).toBe(201);
      const history = await sut.inject({ url: `${base}/predictions?scope=all`, headers });
      expect(history.json().predictions.map((pick: { run: number }) => pick.run)).toEqual([2, 1]);
      expect((await sut.inject(`${base}/leaderboard/${before.userId}`)).json().predictions).toHaveLength(1);
      expect((await sut.inject(`${base}/leaderboard`)).json().leaderboard).toEqual([before]);
      for (let i = 0; i < 20; i++) {
        const step = await db.live.append("demo", { actorId: admin.user.id });
        if (step.status === "appended" && step.event.score.legalBalls >= 12) break;
      }
      for (const job of await db.jobs.claim("settle", 100)) {
        const delivery = await db.engagement.ball(job.matchId, job.seq);
        if (!delivery) throw new Error("Missing delivery");
        await db.jobs.settle(job, delivery);
      }
      const latest = (await sut.inject(`${base}/leaderboard?run=2`)).json().leaderboard[0];
      const total = (await sut.inject(`${base}/leaderboard`)).json().leaderboard[0];
      expect(total.points).toBe(before.points + latest.points);
      const details = (await sut.inject(`${base}/leaderboard/${before.userId}`)).json().predictions;
      expect(details.map((row: { points: number }) => row.points)).toEqual([latest.points, before.points]);
    }, 30_000);
  });
} else {
  it.skip("requires a fresh MATCH_TEST_DATABASE_URL and AUTH_TEST_REDIS_URL for live integration checks", () => {});
}
