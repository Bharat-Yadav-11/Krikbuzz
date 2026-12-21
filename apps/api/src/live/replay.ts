import type { BallEvent } from "@krikbuzz/contracts";
import { type MatchStore } from "@krikbuzz/db";

export const matchIdPattern = /^[\w-]{1,80}$/;

export function parseCursor(value?: string | null) {
  if (value == null) return 0;
  const number = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(number) ? number : undefined;
}

export async function* replayBalls(store: Pick<MatchStore, "balls">, matchId: string, from: number, through: number): AsyncGenerator<BallEvent> {
  let cursor = from;
  while (cursor < through) {
    const page = await store.balls(matchId, cursor, through);
    if (page.length === 0) throw new Error("Persisted delivery range has a gap");
    for (const ball of page) {
      if (ball.seq !== cursor + 1) throw new Error("Persisted deliveries are out of sequence");
      cursor = ball.seq;
      yield ball;
    }
  }
}
