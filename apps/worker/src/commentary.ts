import { cloudflareConfig, commentaryFor, formatDelivery, geminiConfigured, GeminiUnavailable } from "@krikbuzz/ai";
import { audienceKey, type BallEvent } from "@krikbuzz/contracts";
import { demoIntervalMs } from "@krikbuzz/cricket";
import type { Redis } from "ioredis";

export function createCommentator(redis: Pick<Redis, "zcount">, namespace: string) {
  const cloudflare = cloudflareConfig();
  const watching = new Set<string>();
  const enabled = Boolean(cloudflare) || (geminiConfigured() && process.env.GEMINI_BALL_COMMENTARY !== "false");

  return async function comment(matchId: string, ball: BallEvent, attempts: number, previous: readonly BallEvent[] = []) {
    const fallback = { text: formatDelivery(ball, previous), model: null, retryAfter: undefined };
    if (!enabled) return fallback;
    if (cloudflare && (attempts > 2 || Date.now() - Date.parse(ball.recordedAt) >= 4 * demoIntervalMs)) return fallback;
    const active = await redis.zcount(audienceKey(namespace, matchId), `(${Date.now()}`, "+inf").catch(() => 0);
    if (Boolean(active) !== watching.has(matchId)) {
      if (active) watching.add(matchId);
      else watching.delete(matchId);
      console.info("Commentary audience changed", { matchId, active: Boolean(active) });
    }
    if (!active) return fallback;
    try {
      return { ...await commentaryFor(ball, cloudflare, previous), retryAfter: undefined };
    } catch (error) {
      if (cloudflare) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        return timedOut && attempts === 1 ? { ...fallback, retryAfter: 500 } : fallback;
      }
      const delay = Math.min(120_000, 2_000 * 2 ** attempts);
      return { ...fallback, retryAfter: error instanceof GeminiUnavailable ? Math.max(delay, error.retryAfterMs) : delay };
    }
  };
}
