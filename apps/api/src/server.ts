import { openDatabase } from "@krikbuzz/db";
import { Redis } from "ioredis";
import { createApp } from "./app.js";
import { createRateLimiter } from "./auth/rate-limit.js";
import { authRoutes } from "./auth/routes.js";
import { chatRateLimit } from "./live/chat-rate.js";
import { registerHub } from "./live/hub.js";
import { matchRoutes } from "./live/routes.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const port = Number(process.env.PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is required");

const production = process.env.NODE_ENV === "production";
const configuredOrigins = process.env.WEB_ORIGINS ?? (production ? "" : "http://localhost:3000,http://127.0.0.1:3000");
const origins = new Set(configuredOrigins.split(",").map((origin) => origin.trim()).filter(Boolean));
if (production && (origins.size === 0 || [...origins].some((origin) => !origin.startsWith("https://")))) {
  throw new Error("WEB_ORIGINS must contain production HTTPS origins");
}
const trustProxy = process.env.TRUSTED_PROXY_ADDRESSES?.split(",").map((value) => value.trim()).filter(Boolean);

const db = openDatabase(databaseUrl);
const app = createApp(db, {
  trustProxy: trustProxy?.length ? trustProxy : false,
  logger: { redact: ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']"] }
});

const redis = new Redis(redisUrl, {
  lazyConnect: true,
  enableOfflineQueue: false,
  connectTimeout: 2_000,
  commandTimeout: 1_500,
  maxRetriesPerRequest: 1
});
redis.on("error", () => app.log.warn("Authentication rate limit store unavailable"));
void redis.connect().catch(() => undefined);

app.register(authRoutes, { prefix: "/api/auth", store: db.auth,
  checkRateLimit: createRateLimiter(redis), origins, secureCookies: production });
const namespace = process.env.REALTIME_NAMESPACE ?? "krikbuzz";
app.register(matchRoutes, { prefix: "/api/matches", store: db.live, fan: db.engagement, auth: db.auth, push: db.push,
  limitChat: chatRateLimit(redis, namespace), checkRateLimit: createRateLimiter(redis) });
registerHub(app, db.live, redis.duplicate({ lazyConnect: true }), namespace, origins);

db.onIdleError((err) => app.log.error({ err }, "Idle database connection failed"));
app.addHook("onClose", async () => {
  redis.disconnect();
  await db.close();
});

const stop = async () => {
  try {
    await app.close();
  } catch (err) {
    app.log.error({ err }, "API shutdown failed");
    process.exitCode = 1;
  }
};

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void stop());
}

try {
  await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
} catch (err) {
  app.log.error({ err }, "API startup failed");
  await stop();
  process.exitCode = 1;
}
