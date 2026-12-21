import {
  healthResponseSchema,
  matchesResponseSchema,
  type HealthResponse,
  type MatchesResponse
} from "@krikbuzz/contracts";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { openDatabase } from "@krikbuzz/db";

type MatchStore = Pick<ReturnType<typeof openDatabase>, "checkReadiness" | "listMatches">;

export function createApp(store: MatchStore, options: FastifyServerOptions = {}) {
  const app = Fastify({
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    ...options
  });

  app.get<{ Reply: HealthResponse }>("/api/health", {
    schema: { response: { 200: healthResponseSchema } }
  }, async () => ({ status: "ok" }));

  app.get("/api/ready", async (request, reply) => {
    try {
      await store.checkReadiness();
      return { status: "ready" };
    } catch (error) {
      request.log.warn({ err: error }, "Database readiness check failed");
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.get<{ Reply: { 200: MatchesResponse; 503: { error: string } } }>("/api/matches", {
    schema: { response: { 200: matchesResponseSchema } }
  }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      return reply.code(200).send({ matches: await store.listMatches() });
    } catch (error) {
      request.log.error({ err: error }, "Match directory unavailable");
      return reply.code(503).send({ error: "MATCHES_UNAVAILABLE" });
    }
  });

  return app;
}
