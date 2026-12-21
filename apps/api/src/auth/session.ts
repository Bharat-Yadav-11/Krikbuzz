import { createHash, randomBytes } from "node:crypto";
import type { UserRole } from "@krikbuzz/contracts";
import type { AuthStore } from "@krikbuzz/db";
import type { FastifyReply, FastifyRequest } from "fastify";

export const refreshCookie = "krikbuzz_refresh";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function digestToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function issueTokens() {
  const token = randomBytes(32).toString("base64url");
  const refresh = randomBytes(32).toString("base64url");
  return { token, refresh, digests: { access: digestToken(token), refresh: digestToken(refresh) } };
}

export function readRefreshToken(value: string | undefined) {
  return value && tokenPattern.test(value) ? digestToken(value) : undefined;
}

export function readBearerToken(header: string | undefined) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? "")?.[1];
  return token ? digestToken(token) : undefined;
}

export async function authorize(
  store: Pick<AuthStore, "findSessionUser">,
  request: FastifyRequest,
  reply: FastifyReply,
  role?: UserRole
) {
  const digest = readBearerToken(request.headers.authorization);
  const user = digest ? await store.findSessionUser(digest) : undefined;
  if (!user) {
    void reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "UNAUTHENTICATED" });
    return null;
  }
  if (role && user.role !== role) {
    void reply.code(403).send({ error: "FORBIDDEN" });
    return null;
  }
  return user;
}
