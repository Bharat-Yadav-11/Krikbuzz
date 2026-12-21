import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

export type CheckRateLimit = (scope: string, identity: string, limit: number, seconds: number) => Promise<number>;

export function createRateLimiter(redis: Redis): CheckRateLimit {
  return async (scope, identity, limit, seconds) => {
    const digest = createHash("sha256").update(identity).digest("hex");
    const result = await redis.eval(
      `local count = redis.call('INCR', KEYS[1])
       if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
       if count > tonumber(ARGV[2]) then return redis.call('TTL', KEYS[1]) end
       return -1`,
      1, `krikbuzz:auth:${scope}:${digest}`, seconds, limit
    );
    if (typeof result !== "number" || result < -1) throw new Error("Invalid rate limit response");
    return result === -1 ? 0 : Math.max(1, result);
  };
}
