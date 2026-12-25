const granite = "@cf/ibm-granite/granite-4.0-h-micro";

export function cloudflareConfig(env: NodeJS.ProcessEnv = process.env) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId && !token) return undefined;
  if (!accountId || !token) throw new Error("Set both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN");
  const configured = env.CLOUDFLARE_AI_MODEL?.trim();
  const model = !configured || configured === "granite-4.0-h-micro" ? granite : configured;
  if (!/^@cf\/[\w.-]+\/[\w.-]+$/.test(model)) throw new Error("Invalid CLOUDFLARE_AI_MODEL");
  return { accountId, token, model };
}

export type CloudflareConfig = NonNullable<ReturnType<typeof cloudflareConfig>> & { onUsage?: (neurons: number) => void };
let availableAt = 0;

type CloudflareReply = {
  success?: boolean;
  result?: { response?: string; usage?: { neurons?: number };
    choices?: { finish_reason?: string; text?: string; message?: { content?: string } }[] };
};

const topics = [
  "tea break", "taxi meter", "last samosa", "office printer", "traffic jam", "fireworks", "sleepy alarm clock",
  "shopping cart", "office lift", "popcorn", "monsoon", "slow Wi-Fi", "group chat", "alarm bell", "office lunch",
  "rickshaw", "pizza delivery", "bus queue", "school bell", "wedding dance", "movie trailer", "mango season",
  "street market", "phone battery", "toaster", "board game", "Friday meeting", "pressure cooker", "train journey"
];

export async function cloudflareAside(config: CloudflareConfig, mood: string, seq: number) {
  if (Date.now() < availableAt) throw new Error("Cloudflare commentary is cooling down");
  const topic = topics[seq % topics.length];
  const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}/ai/run/${config.model}`);
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(2_200),
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: `Express a ${mood} with a funny ${topic} metaphor. Just the metaphor, 5-8 words. No names or stats.` }],
      max_tokens: 20
    })
  });
  if (!response.ok) {
    const wait = Number(response.headers.get("retry-after"));
    const delay = response.status === 429 ? Math.max(60_000, Number.isFinite(wait) ? wait * 1000 : 0)
      : response.status === 401 || response.status === 403 ? 300_000 : 10_000;
    availableAt = Math.max(availableAt, Date.now() + delay);
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`Cloudflare commentary returned HTTP ${response.status}`);
  }

  const { success, result } = await response.json() as CloudflareReply;
  if (typeof result?.usage?.neurons === "number") config.onUsage?.(result.usage.neurons);
  const choice = result?.choices?.[0];
  if (!success || (choice?.finish_reason && choice.finish_reason !== "stop")) {
    throw new Error("Cloudflare commentary was incomplete");
  }
  const text = [choice?.message?.content, choice?.text, result?.response]
    .find((value) => typeof value === "string" && value.trim());
  let aside = text?.replace(/["“”]/gu, "").trim();
  if (aside?.toLowerCase().startsWith(`${mood}:`)) aside = aside.slice(mood.length + 1).trim();
  return { data: { aside }, model: config.model };
}
