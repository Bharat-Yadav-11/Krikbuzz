import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";

export function chatRateLimit(redis: Redis, namespace: string) {
  return async (userId: string) => {
    const result = await redis.eval(`
      local t = redis.call('TIME')
      local now = t[1] * 1000 + math.floor(t[2] / 1000)
      redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - 10000)
      if redis.call('ZCARD', KEYS[1]) >= 5 then
        local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
        return math.max(1, math.ceil((10000 - now + tonumber(first[2])) / 1000))
      end
      redis.call('ZADD', KEYS[1], now, ARGV[1])
      redis.call('PEXPIRE', KEYS[1], 10000)
      return 0`, 1, `${namespace}:chat:rate:${userId}`, randomUUID());
    if (typeof result !== "number") throw new Error("Invalid chat rate limit response");
    return result;
  };
}
