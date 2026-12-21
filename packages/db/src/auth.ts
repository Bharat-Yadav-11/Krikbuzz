import type { AuthUser, UserRole } from "@krikbuzz/contracts";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accessTokens, roleChanges, sessions, users } from "./schema.js";

type TokenDigests = { access: string; refresh: string };
type SessionResult = { user: AuthUser; expiresAt: Date };
type RotationResult =
  | ({ status: "rotated" } & SessionResult)
  | { status: "conflict" | "invalid" };

type Transaction = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

const publicUser = { id: users.id, email: users.email, name: users.name, role: users.role };
const minute = 60_000;
const hour = 60 * minute;

function accessExpiresAt(role: UserRole, now: Date, sessionExpiry: Date) {
  const lifetime = (role === "admin" ? 5 : 15) * minute;
  return new Date(Math.min(now.getTime() + lifetime, sessionExpiry.getTime()));
}

async function insertSession(tx: Transaction, user: AuthUser, tokens: TokenDigests) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (user.role === "admin" ? 8 : 30 * 24) * hour);
  const [session] = await tx.insert(sessions).values({
    userId: user.id,
    refreshDigest: tokens.refresh,
    expiresAt
  }).returning({ id: sessions.id });
  if (!session) throw new Error("Session insert returned no row");

  await tx.insert(accessTokens).values({
    digest: tokens.access,
    sessionId: session.id,
    expiresAt: accessExpiresAt(user.role, now, expiresAt)
  });
  return { user, expiresAt };
}

export function createAuthStore(db: NodePgDatabase) {
  return {
    async register(input: { email: string; name: string; passwordHash: string }, tokens: TokenDigests) {
      return db.transaction(async (tx) => {
        const [user] = await tx.insert(users).values(input)
          .onConflictDoNothing({ target: users.email }).returning(publicUser);
        return user ? insertSession(tx, user, tokens) : null;
      });
    },

    async findCredentials(email: string) {
      const [record] = await db.select({ id: users.id, passwordHash: users.passwordHash })
        .from(users).where(eq(users.email, email));
      return record;
    },

    async login(userId: string, passwordHash: string, tokens: TokenDigests) {
      return db.transaction(async (tx) => {
        const [user] = await tx.select(publicUser).from(users)
          .where(and(eq(users.id, userId), eq(users.passwordHash, passwordHash))).for("update");
        return user ? insertSession(tx, user, tokens) : null;
      });
    },

    async findSessionUser(digest: string): Promise<AuthUser | undefined> {
      const now = new Date();
      const [user] = await db.select(publicUser).from(accessTokens)
        .innerJoin(sessions, eq(accessTokens.sessionId, sessions.id))
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(accessTokens.digest, digest), gt(accessTokens.expiresAt, now),
          gt(sessions.expiresAt, now), isNull(sessions.revokedAt)));
      return user;
    },

    async rotate(refreshDigest: string, tokens: TokenDigests): Promise<RotationResult> {
      return db.transaction(async (tx) => {
        const [record] = await tx.select({ session: sessions, user: publicUser }).from(sessions)
          .innerJoin(users, eq(sessions.userId, users.id))
          .where(and(isNull(sessions.revokedAt), or(eq(sessions.refreshDigest, refreshDigest),
            eq(sessions.previousRefreshDigest, refreshDigest)))).for("update", { of: sessions });
        const now = new Date();
        if (!record || record.session.expiresAt <= now) return { status: "invalid" };

        const { session, user } = record;
        if (session.refreshDigest !== refreshDigest) {
          // Another tab may still be receiving the replacement cookie.
          if (now.getTime() - session.rotatedAt.getTime() < 10_000) return { status: "conflict" };
          await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, session.id));
          return { status: "invalid" };
        }

        await tx.update(sessions).set({
          refreshDigest: tokens.refresh,
          previousRefreshDigest: session.refreshDigest,
          rotatedAt: now
        }).where(eq(sessions.id, session.id));
        await tx.insert(accessTokens).values({
          digest: tokens.access,
          sessionId: session.id,
          expiresAt: accessExpiresAt(user.role, now, session.expiresAt)
        });
        return { status: "rotated", user, expiresAt: session.expiresAt };
      });
    },

    async logout(credential: { refreshDigest: string } | { accessDigest: string }) {
      const now = new Date();
      const sessionFilter = "refreshDigest" in credential
        ? or(eq(sessions.refreshDigest, credential.refreshDigest),
          eq(sessions.previousRefreshDigest, credential.refreshDigest))
        : eq(sessions.id, db.select({ id: accessTokens.sessionId }).from(accessTokens)
          .where(and(eq(accessTokens.digest, credential.accessDigest), gt(accessTokens.expiresAt, now))));
      await db.update(sessions).set({ revokedAt: now })
        .where(and(isNull(sessions.revokedAt), sessionFilter));
    },

    async setRole(email: string, role: UserRole) {
      return db.transaction(async (tx) => {
        const [user] = await tx.select({ id: users.id, role: users.role }).from(users)
          .where(eq(users.email, email)).for("update");
        if (!user || user.role === role) return user?.role;

        await tx.update(users).set({ role }).where(eq(users.id, user.id));
        await tx.update(sessions).set({ revokedAt: new Date() })
          .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
        await tx.insert(roleChanges).values({ userId: user.id, previousRole: user.role, newRole: role });
        return role;
      });
    }
  };
}

export type AuthStore = ReturnType<typeof createAuthStore>;
