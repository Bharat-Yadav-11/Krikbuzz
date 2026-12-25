import { cloudflareConfig, commentaryFor, formatDelivery, geminiConfigured, GeminiUnavailable } from "@krikbuzz/ai";
import { audienceKey, type BallEvent } from "@krikbuzz/contracts";
import { demoIntervalMs } from "@krikbuzz/cricket";
import type { Redis } from "ioredis";

export function createCommentator(redis: Pick<Redis, "zcount">, namespace: string) {
  const cloudflare = cloudflareConfig();
  const enabled = Boolean(cloudflare) || (geminiConfigured() && process.env.GEMINI_BALL_COMMENTARY !== "false");
  const viewersOnly = process.env.COMMENTARY_VIEWERS_ONLY === "true" ||
    (Boolean(cloudflare) && process.env.COMMENTARY_VIEWERS_ONLY !== "false");

  return async function comment(matchId: string, ball: BallEvent, attempts: number, previous: readonly BallEvent[] = []) {
    const fallback = { text: formatDelivery(ball, previous), model: null, retryAfter: undefined };
    if (!enabled) return fallback;
    if (cloudflare && (attempts > 1 || Date.now() - Date.parse(ball.recordedAt) >= demoIntervalMs)) return fallback;
    if (viewersOnly) {
      const active = await redis.zcount(audienceKey(namespace, matchId), `(${Date.now()}`, "+inf").catch(() => 0);
      if (!active) return fallback;
    }
    try {
      return { ...await commentaryFor(ball, cloudflare, previous), retryAfter: undefined };
    } catch (error) {
      if (cloudflare) return fallback;
      const delay = Math.min(120_000, 2_000 * 2 ** attempts);
      return { ...fallback, retryAfter: error instanceof GeminiUnavailable ? Math.max(delay, error.retryAfterMs) : delay };
    }
  };
}
