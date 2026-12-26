import { randomUUID } from "node:crypto";
import type { AuthResponse } from "@krikbuzz/contracts";
import { openDatabase } from "@krikbuzz/db";
import { hash } from "@node-rs/argon2";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createRateLimiter } from "../src/auth/rate-limit.js";
import { authRoutes } from "../src/auth/routes.js";
import { authorize, issueTokens } from "../src/auth/session.js";

const databaseUrl = process.env.AUTH_TEST_DATABASE_URL;
const redisUrl = process.env.AUTH_TEST_REDIS_URL;
const origin = "https://test.krikbuzz.example";
const credentials = { password: "Krikbuzz7!", name: "Test Fan" };
const authPath = "/api/auth";
const uniqueEmail = () => `fan-${randomUUID()}@example.test`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function getCookie(header: string | string[] | undefined) {
  if (typeof header !== "string") throw new Error("Expected one refresh cookie");
  return header.split(";")[0] ?? "";
}

if (databaseUrl && redisUrl) {
  describe("authentication with PostgreSQL and Valkey", () => {
    const db = openDatabase(databaseUrl);
    const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0 });
    const checkRateLimit = createRateLimiter(redis);
    const namespace = randomUUID();
    const app = createApp(db);

    beforeAll(async () => {
      await redis.connect();
      app.register(authRoutes, { prefix: authPath, store: db.auth,
        checkRateLimit: (scope, key, limit, seconds) => checkRateLimit(`${namespace}:${scope}`, key, limit, seconds),
        origins: new Set([origin]), secureCookies: true });
      app.get("/test/admin", async (request, reply) => {
        const admin = await authorize(db.auth, request, reply, "admin");
        return admin ? { role: admin.role } : reply;
      });
      await app.ready();
    });

    afterAll(async () => {
      await app.close();
      redis.disconnect();
      await db.close();
    });

    it("accepts the goal signup and login bodies and issues revocable Bearer access", async () => {
      const email = uniqueEmail();
      const registered = await app.inject({ method: "POST", url: `${authPath}/signup`,
        payload: { email: email.toUpperCase(), ...credentials } });
      expect(registered.statusCode).toBe(201);
      expect(registered.headers["set-cookie"]).toBeUndefined();
      expect(registered.headers["cache-control"]).toBe("no-store");
      const signup = registered.json<AuthResponse>();
      expect(signup.user).toEqual({ id: expect.any(String), email, name: credentials.name, role: "fan" });
      expect(await db.auth.findCredentials(email)).toEqual({ id: signup.user.id, passwordHash: expect.stringMatching(/^\$argon2id\$/) });

      const loggedIn = await app.inject({ method: "POST", url: `${authPath}/login`,
        payload: { email, password: credentials.password } });
      expect(loggedIn.statusCode).toBe(200);
      const login = loggedIn.json<AuthResponse>();
      const headers = bearer(login.token);
      expect(login.token).not.toBe(signup.token);
      expect((await app.inject({ url: `${authPath}/me`, headers })).json()).toEqual({ user: signup.user });
      expect((await app.inject({ method: "POST", url: `${authPath}/logout`, headers })).statusCode).toBe(204);
      expect((await app.inject({ url: `${authPath}/me`, headers })).statusCode).toBe(401);
      expect((await app.inject({ url: `${authPath}/me`, headers: bearer(signup.token) })).statusCode).toBe(200);
    });

    it("enforces each signup password rule before writing an account", async () => {
      const email = uniqueEmail();
      for (const password of ["Krik7!xyz", "krikbuzz7!", "KRIKBUZZ7!", "Krikbuzz!!", "Krikbuzz77"]) {
        const response = await app.inject({ method: "POST", url: `${authPath}/signup`, payload: { ...credentials, email, password } });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({ error: "PASSWORD_REQUIREMENTS_NOT_MET" });
        expect(await db.auth.findCredentials(email)).toBeUndefined();
      }
    });

    it("signs in existing accounts whose passwords were accepted under the old policy", async () => {
      const email = uniqueEmail();
      const password = "password123";
      const { digests } = issueTokens();
      const account = await db.auth.register({ email, name: credentials.name, passwordHash: await hash(password) }, digests);
      expect(account?.user.email).toBe(email);
      const response = await app.inject({ method: "POST", url: `${authPath}/login`, payload: { email, password } });
      expect(response.statusCode).toBe(200);
      expect(response.json<AuthResponse>().user.email).toBe(email);
    });

    it("handles competing signups and prevents signup role overrides", async () => {
      const email = uniqueEmail();
      const request = { method: "POST" as const, url: `${authPath}/signup`, payload: { email, ...credentials } };
      expect((await app.inject({ ...request, payload: { ...request.payload, role: "admin" } })).statusCode).toBe(400);
      const attempts = await Promise.all([app.inject(request), app.inject(request)]);
      expect(attempts.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    });

    it("distinguishes an optional browser session check from a required refresh", async () => {
      const request = { method: "POST" as const, url: `${authPath}/refresh` };
      expect((await app.inject({ ...request, headers: { origin } })).statusCode).toBe(401);
      const guest = await app.inject({ ...request, headers: { origin, "x-session-probe": "optional" } });
      expect(guest.statusCode).toBe(204);
      expect(guest.body).toBe("");
      expect((await app.inject({ ...request, headers: { origin: "https://invalid.test", "x-session-probe": "optional" } })).statusCode).toBe(403);
    });

    it("rotates the refresh cookie, handles racing refreshes, and revokes the session on sign-out", async () => {
      const registered = await app.inject({ method: "POST", url: `${authPath}/signup`, headers: { origin },
        payload: { email: uniqueEmail(), ...credentials } });
      expect(registered.statusCode).toBe(201);
      const firstHeader = registered.headers["set-cookie"];
      expect(firstHeader).toEqual(expect.stringMatching(/Path=\/api\/auth.*HttpOnly.*Secure.*SameSite=Lax/i));
      const firstCookie = getCookie(firstHeader);
      const refresh = { method: "POST" as const, url: `${authPath}/refresh`, headers: { origin, cookie: firstCookie } };
      expect((await app.inject({ ...refresh, headers: { cookie: firstCookie } })).statusCode).toBe(403);
      const rotations = await Promise.all([app.inject(refresh), app.inject(refresh)]);
      const success = rotations.find((response) => response.statusCode === 200);
      const conflict = rotations.find((response) => response.statusCode === 409);
      if (!success || !conflict) throw new Error("Expected one committed rotation and one conflict");
      expect(conflict.headers["set-cookie"]).toBeUndefined();
      const nextCookie = getCookie(success.headers["set-cookie"]);
      expect(nextCookie).not.toBe(firstCookie);
      const first = registered.json<AuthResponse>();
      const second = success.json<AuthResponse>();
      expect((await app.inject({ url: `${authPath}/me`, headers: bearer(first.token) })).statusCode).toBe(200);
      const logout = await app.inject({ method: "POST", url: `${authPath}/logout`, headers: { origin, cookie: nextCookie } });
      expect(logout.statusCode).toBe(204);
      for (const token of [first.token, second.token]) {
        expect((await app.inject({ url: `${authPath}/me`, headers: bearer(token) })).statusCode).toBe(401);
      }
      expect((await app.inject({ ...refresh, headers: { origin, cookie: nextCookie } })).statusCode).toBe(401);
    });

    it("requires the current admin role and revokes sessions across role changes", async () => {
      const email = uniqueEmail();
      const registered = await app.inject({ method: "POST", url: `${authPath}/signup`, payload: { email, ...credentials } });
      const fan = registered.json<AuthResponse>();
      expect((await app.inject("/test/admin")).statusCode).toBe(401);
      expect((await app.inject({ url: "/test/admin", headers: bearer(fan.token) })).statusCode).toBe(403);
      expect(await db.auth.setRole(email, "admin")).toBe("admin");
      expect((await app.inject({ url: "/test/admin", headers: bearer(fan.token) })).statusCode).toBe(401);

      const loggedIn = await app.inject({ method: "POST", url: `${authPath}/login`, payload: { email, password: credentials.password } });
      const admin = loggedIn.json<AuthResponse>();
      expect(admin.user.role).toBe("admin");
      expect((await app.inject({ url: "/test/admin", headers: bearer(admin.token) })).statusCode).toBe(200);
      expect(await db.auth.setRole(email, "fan")).toBe("fan");
      expect((await app.inject({ url: "/test/admin", headers: bearer(admin.token) })).statusCode).toBe(401);
    });

    it("expires an access token independently from the browser session", async () => {
      const registered = await app.inject({ method: "POST", url: `${authPath}/signup`, headers: { origin },
        payload: { email: uniqueEmail(), ...credentials } });
      expect(registered.statusCode).toBe(201);
      const cookie = getCookie(registered.headers["set-cookie"]);
      const { token } = registered.json<AuthResponse>();
      vi.setSystemTime(new Date(Date.now() + 16 * 60_000));
      try {
        expect((await app.inject({ url: `${authPath}/me`, headers: bearer(token) })).statusCode).toBe(401);
        const refresh = await app.inject({ method: "POST", url: `${authPath}/refresh`, headers: { origin, cookie } });
        expect(refresh.statusCode).toBe(200);
        expect((await app.inject({ url: `${authPath}/me`, headers: bearer(refresh.json<AuthResponse>().token) })).statusCode).toBe(200);
      } finally {
        vi.useRealTimers();
      }
    });

    it("revokes the session when the prior refresh token is used after the race window", async () => {
      const registered = await app.inject({ method: "POST", url: `${authPath}/signup`, headers: { origin },
        payload: { email: uniqueEmail(), ...credentials } });
      expect(registered.statusCode).toBe(201);
      const cookie = getCookie(registered.headers["set-cookie"]);
      const refresh = { method: "POST" as const, url: `${authPath}/refresh`, headers: { origin, cookie } };
      const rotated = await app.inject(refresh);
      expect(rotated.statusCode).toBe(200);

      vi.setSystemTime(new Date(Date.now() + 11_000));
      try {
        expect((await app.inject(refresh)).statusCode).toBe(401);
        const headers = bearer(rotated.json<AuthResponse>().token);
        expect((await app.inject({ url: `${authPath}/me`, headers })).statusCode).toBe(401);
      } finally {
        vi.useRealTimers();
      }
    });

    it("throttles repeated requests by normalized account and rejects an untrusted browser origin", async () => {
      const email = uniqueEmail();
      const login = { method: "POST" as const, url: `${authPath}/login`, payload: { email, password: credentials.password } };
      expect((await app.inject({ ...login, headers: { origin: "https://elsewhere.example" } })).statusCode).toBe(403);
      for (let attempt = 0; attempt < 10; attempt++) {
        const rejected = await app.inject(login);
        expect(rejected.statusCode).toBe(401);
        expect(rejected.json()).toEqual({ error: "INVALID_CREDENTIALS" });
      }
      const limited = await app.inject({ ...login, payload: { ...login.payload, email: email.toUpperCase() } });
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    });
  });
} else {
  it.skip("requires AUTH_TEST_DATABASE_URL and AUTH_TEST_REDIS_URL for authentication integration checks", () => {});
}
