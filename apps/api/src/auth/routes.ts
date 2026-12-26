import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import { Algorithm, hash, verify } from "@node-rs/argon2";
import { signupPasswordRules, type AuthResponse, type LoginInput, type SignupInput } from "@krikbuzz/contracts";
import type { AuthStore } from "@krikbuzz/db";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import type { CheckRateLimit } from "./rate-limit.js";
import { authorize, issueTokens, readBearerToken, readRefreshToken, refreshCookie } from "./session.js";

type AuthOptions = {
  store: AuthStore;
  checkRateLimit: CheckRateLimit;
  origins: ReadonlySet<string>;
  secureCookies: boolean;
};

const argonOptions = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const email = { type: "string", format: "email", maxLength: 254 };
const string = { type: "string" };
const authResponse = {
  type: "object",
  required: ["token", "user"],
  properties: {
    token: string,
    user: {
      type: "object",
      required: ["id", "email", "name", "role"],
      properties: { id: string, email: string, name: string, role: { type: "string", enum: ["fan", "admin"] } }
    }
  }
};

function checkOrigin(request: FastifyRequest, options: AuthOptions, required = false) {
  const origin = request.headers.origin;
  return origin === undefined ? !required : options.origins.has(origin);
}

function retryAfter(reply: FastifyReply, seconds: number) {
  return reply.header("Retry-After", seconds).code(429).send({ error: "RATE_LIMITED" });
}

export const authRoutes: FastifyPluginAsync<AuthOptions> = async (app, options) => {
  const { store, checkRateLimit } = options;
  await app.register(cookie);

  const dummyHash = await hash(randomBytes(32), argonOptions);
  const cookieOptions = { httpOnly: true, secure: options.secureCookies, sameSite: "lax", path: "/api/auth" } as const;
  let activePasswordJobs = 0;

  async function withPasswordSlot<T>(work: () => Promise<T>) {
    if (activePasswordJobs >= 4) return null;
    activePasswordJobs++;
    try {
      return await work();
    } finally {
      activePasswordJobs--;
    }
  }

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (request.method === "POST" && !checkOrigin(request, options)) {
      return reply.code(403).send({ error: "ORIGIN_FORBIDDEN" });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" &&
      error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: "INVALID_REQUEST" });
    }
    request.log.error({ errorType: error instanceof Error ? error.name : "Unknown" }, "Authentication request failed");
    return reply.code(503).send({ error: "AUTH_UNAVAILABLE" });
  });

  async function limitCredentials(request: FastifyRequest, account: string) {
    const fromIp = await checkRateLimit("credentials-ip", request.ip, 40, 60);
    return fromIp || checkRateLimit("credentials-account", account, 10, 600);
  }

  app.post<{ Body: SignupInput }>("/signup", {
    bodyLimit: 4_096,
    schema: {
      body: {
        type: "object",
        required: ["email", "password", "name"],
        additionalProperties: false,
        properties: {
          email,
          password: { type: "string", maxLength: 128 },
          name: { type: "string", minLength: 1, maxLength: 80 }
        }
      },
      response: { 201: authResponse }
    }
  }, async (request, reply) => {
    const account = request.body.email.toLowerCase();
    const name = request.body.name.trim();
    if (!name) return reply.code(400).send({ error: "INVALID_REQUEST" });
    if (!signupPasswordRules.every((rule) => rule.test(request.body.password))) {
      return reply.code(400).send({ error: "PASSWORD_REQUIREMENTS_NOT_MET" });
    }
    const cooldown = await limitCredentials(request, account);
    if (cooldown) return retryAfter(reply, cooldown);

    const passwordHash = await withPasswordSlot(() => hash(request.body.password, argonOptions));
    if (!passwordHash) return reply.code(503).send({ error: "AUTH_UNAVAILABLE" });

    const tokens = issueTokens();
    const result = await store.register({ email: account, name, passwordHash }, tokens.digests);
    if (!result) return reply.code(409).send({ error: "ACCOUNT_UNAVAILABLE" });
    if (request.headers.origin) reply.setCookie(refreshCookie, tokens.refresh, { ...cookieOptions, expires: result.expiresAt });
    return reply.code(201).send({ token: tokens.token, user: result.user } satisfies AuthResponse);
  });

  app.post<{ Body: LoginInput }>("/login", {
    bodyLimit: 4_096,
    schema: {
      body: {
        type: "object",
        required: ["email", "password"],
        additionalProperties: false,
        properties: { email, password: { type: "string", minLength: 1, maxLength: 128 } }
      },
      response: { 200: authResponse }
    }
  }, async (request, reply) => {
    const account = request.body.email.toLowerCase();
    const cooldown = await limitCredentials(request, account);
    if (cooldown) return retryAfter(reply, cooldown);

    const credentials = await store.findCredentials(account);
    const verified = await withPasswordSlot(() => verify(credentials?.passwordHash ?? dummyHash, request.body.password));
    if (verified === null) return reply.code(503).send({ error: "AUTH_UNAVAILABLE" });
    if (!credentials || !verified) return reply.code(401).send({ error: "INVALID_CREDENTIALS" });

    const tokens = issueTokens();
    const result = await store.login(credentials.id, credentials.passwordHash, tokens.digests);
    if (!result) return reply.code(401).send({ error: "INVALID_CREDENTIALS" });
    if (request.headers.origin) reply.setCookie(refreshCookie, tokens.refresh, { ...cookieOptions, expires: result.expiresAt });
    return { token: tokens.token, user: result.user } satisfies AuthResponse;
  });

  app.post<{ Reply: AuthResponse | { error: string } | void }>("/refresh", {
    bodyLimit: 4_096, schema: { response: { 200: authResponse } }
  }, async (request, reply) => {
    if (!checkOrigin(request, options, true)) return reply.code(403).send({ error: "ORIGIN_FORBIDDEN" });
    const guest = () => request.headers["x-session-probe"] === "optional"
      ? reply.code(204).send()
      : reply.code(401).send({ error: "UNAUTHENTICATED" });
    const digest = readRefreshToken(request.cookies[refreshCookie]);
    if (!digest) return guest();
    const cooldown = await checkRateLimit("refresh-ip", request.ip, 120, 60);
    if (cooldown) return retryAfter(reply, cooldown);

    const tokens = issueTokens();
    const result = await store.rotate(digest, tokens.digests);
    if (result.status === "conflict") return reply.code(409).send({ error: "REFRESH_IN_PROGRESS" });
    if (result.status !== "rotated") return guest();
    reply.setCookie(refreshCookie, tokens.refresh, { ...cookieOptions, expires: result.expiresAt });
    return { token: tokens.token, user: result.user } satisfies AuthResponse;
  });

  app.post("/logout", { bodyLimit: 4_096 }, async (request, reply) => {
    const refreshDigest = readRefreshToken(request.cookies[refreshCookie]);
    if (refreshDigest) {
      if (!checkOrigin(request, options, true)) return reply.code(403).send({ error: "ORIGIN_FORBIDDEN" });
      await store.logout({ refreshDigest });
    } else {
      const accessDigest = readBearerToken(request.headers.authorization);
      if (accessDigest) await store.logout({ accessDigest });
    }
    return reply.clearCookie(refreshCookie, cookieOptions).code(204).send();
  });

  app.get("/me", async (request, reply) => {
    const user = await authorize(store, request, reply);
    if (user) return { user };
    return reply;
  });
};
