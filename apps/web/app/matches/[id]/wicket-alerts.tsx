"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { BellOff, BellRing, Check } from "lucide-react";
import { fanRequest, getSessionUser, subscribeToSession } from "../../_auth/client";

function publicKeyBytes(value: string) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export function WicketAlerts({ base }: { base: string }) {
  const userId = useSyncExternalStore(subscribeToSession, getSessionUser, () => null)?.id;
  const [enabled, setEnabled] = useState<boolean | null | "unknown">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matchId = base.split("/").at(-1)!;
  const endpointPath = `${base}/push`;

  useEffect(() => {
    let cancelled = false;
    let checking = false;
    async function check() {
      if (busy || checking) return;
      checking = true;
      try {
        let active = false;
        if (userId && supported() && Notification.permission === "granted") {
          const registration = await navigator.serviceWorker.getRegistration();
          const subscription = await registration?.pushManager.getSubscription();
          if (subscription) {
            const response = await fanRequest(endpointPath + "/status", json("POST", { endpoint: subscription.endpoint }));
            if (!response.ok) throw new Error("Status unavailable");
            active = (await response.json()).enabled === true;
          }
        }
        if (!cancelled) setEnabled(active);
      } catch {
        if (!cancelled) setEnabled("unknown");
      } finally { checking = false; }
    }
    function refresh() { if (!document.hidden) void check(); }
    void check();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [endpointPath, userId, busy]);

  async function update(next: boolean) {
    if (busy || enabled === next) return;
    setError("");
    if (!userId) { setError("Sign in to manage wicket alerts."); return; }
    if (!supported()) { setError("Wicket alerts are unavailable in this browser."); return; }
    setBusy(true);
    try {
      if (next && Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") {
        setError("Allow notifications in your browser settings, then try again."); return;
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error("Reload the page to finish setting up alerts.");
      const existing = await registration.pushManager.getSubscription();
      if (next) {
        const config = await fetch(endpointPath, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        if (!config.ok) throw new Error("Wicket alerts are temporarily unavailable.");
        const { publicKey } = await config.json() as { publicKey: string };
        const subscription = existing ?? await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: publicKeyBytes(publicKey)
        });
        const { endpoint, keys } = subscription.toJSON();
        const response = await fanRequest(endpointPath, json("POST", { endpoint, keys }));
        if (response.status === 409) throw new Error("Another account uses this browser’s alerts. Turn them off there first.");
        if (!response.ok) throw new Error("Couldn’t enable wicket alerts. Please try again.");
      } else if (existing) {
        const response = await fanRequest(endpointPath, json("DELETE", { endpoint: existing.endpoint }));
        if (!response.ok) throw new Error("Couldn’t turn off alerts. Please try again.");
        if (response.headers.get("X-Push-Endpoint-Idle") === "1") await existing.unsubscribe().catch(() => false);
        const notifications = await registration.getNotifications?.().catch(() => []) ?? [];
        for (const notification of notifications) {
          if (notification.data?.matchId === matchId) notification.close();
        }
      }
      await rememberOptOut(matchId, next).catch(() => undefined);
      setEnabled(next);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t change alerts. Try again shortly.");
    } finally { setBusy(false); }
  }

  const active = enabled === true;
  return <div className="mt-3 space-y-3">
    <p role="status" className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold ${active ? "bg-mint text-pitch" : "bg-paper text-muted"}`}>
      {active ? <BellRing size={16} aria-hidden="true" /> : <BellOff size={16} aria-hidden="true" />}
      {enabled === null ? "Checking wicket alerts…" : enabled === "unknown" ? "Alert status unavailable. Check your connection." : active ? "Wicket alerts are on for this match." : "Wicket alerts are off for this match."}
    </p>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Wicket alerts for this match">
      {[true, false].map((next) => {
        const selected = enabled === next;
        const selectedStyle = next
          ? "border-pitch bg-pitch text-surface"
          : "border-danger/50 bg-danger-bg text-danger";
        return <button key={String(next)} type="button" aria-pressed={selected} disabled={busy || selected}
          className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-sm font-extrabold ${selected ? selectedStyle : "border-divider bg-surface text-pitch hover:bg-mint"}`}
          onClick={() => void update(next)}>
          {selected && <Check size={15} aria-hidden="true" />}
          {next ? (selected ? "Turned on" : "Turn on") : (selected ? "Turned off" : "Turn off")}
        </button>;
      })}
    </div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </div>;
}

function supported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function json(method: "POST" | "DELETE", body: object) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

async function rememberOptOut(matchId: string, on: boolean) {
  const cache = await caches.open("krikbuzz-muted-matches");
  const key = "/matches/" + matchId;
  if (on) await cache.delete(key);
  else await cache.put(key, new Response("off"));
}
