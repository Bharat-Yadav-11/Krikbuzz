import { setTimeout as sleep } from "node:timers/promises";
import { broadcastCall, cloudflareConfig, commentaryFor, formatDelivery } from "@krikbuzz/ai";
import { demoIntervalMs, newFixture, playDelivery } from "@krikbuzz/cricket";

const config = cloudflareConfig();
if (!config) throw new Error("Fill in the Cloudflare account ID and Workers AI token in the root .env first");

const samples = 100;
const costs = [];
const times = [];
const lines = new Set();
let fixture = newFixture(1);
let onTime = 0;
const history = [];
for (let seq = 1; seq <= samples; seq++) {
  const { event, next } = playDelivery(fixture, seq, new Date());
  fixture = next;
  const start = performance.now();
  try {
    const { text } = await commentaryFor(event, { ...config, onUsage: (cost) => costs.push(cost) }, history);
    if (performance.now() - start < demoIntervalMs) onTime++;
    lines.add(text.slice(broadcastCall(event, history).lead.length).trim().toLowerCase());
    console.log(seq, text);
  } catch (error) {
    console.log(seq, "Fallback", formatDelivery(event, history), error instanceof Error ? error.name : "Unknown");
  }
  const duration = performance.now() - start;
  history.push(event);
  if (history.length > 7) history.shift();
  times.push(duration);
  if (seq < samples) await sleep(Math.max(0, demoIntervalMs - duration));
}

const measured = costs.reduce((sum, cost) => sum + cost, 0);
console.log({
  model: config.model, samples, onTime, uniqueReactions: lines.size,
  p95Ms: Math.round(times.sort((a, b) => a - b)[Math.ceil(samples * 0.95) - 1]),
  meteredRequests: costs.length, measuredNeurons: measured,
  estimatedNeuronsPerDay: costs.length === samples ? Math.ceil(measured / samples * 86_400_000 / demoIntervalMs) : "incomplete usage"
});
