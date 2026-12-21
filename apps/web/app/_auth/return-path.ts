const tabs = ["live", "scorecard", "predictions", "leaderboard", "chat", "ask"];

export function matchReturnPath(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\/matches\/[\w-]{1,80}(?:\?|$)/.test(value)) return undefined;
  const target = new URL(value, "https://krikbuzz.invalid");
  const tab = target.searchParams.get("tab");
  return tab && tabs.includes(tab) ? `${target.pathname}?tab=${tab}` : target.pathname;
}
