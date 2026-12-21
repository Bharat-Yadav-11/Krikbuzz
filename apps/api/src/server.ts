import { openDatabase } from "@krikbuzz/db";
import { createApp } from "./app.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const port = Number(process.env.PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const db = openDatabase(databaseUrl);
const app = createApp(db, {
  logger: { redact: ["req.headers.authorization", "req.headers.cookie"] }
});

db.onIdleError((err) => app.log.error({ err }, "Idle database connection failed"));
app.addHook("onClose", () => db.close());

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
