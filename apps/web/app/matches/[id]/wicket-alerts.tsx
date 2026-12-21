"use client";

import { useState } from "react";
import { fanRequest, loadAccount } from "../../_auth/client";

function publicKeyBytes(value: string) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export function WicketAlerts({ base }: { base: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function update(enabled: boolean) {
    if (busy) return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setStatus("Wicket alerts are unavailable in this browser."); return;
    }
    setBusy(true);
    try {
      if (enabled && await Notification.requestPermission() !== "granted") {
        setStatus("Allow notifications in your browser to receive wicket alerts."); return;
      }
      if (!await loadAccount()) { setStatus("Sign in to manage wicket alerts."); return; }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) { setStatus("Reload the page to finish setting up wicket alerts."); return; }
      const existing = await registration.pushManager.getSubscription();
      if (!enabled) {
        if (existing) {
          const response = await fanRequest(`${base}/push`, { method: "DELETE", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: existing.endpoint }) });
          if (!response.ok) throw new Error("Wicket alerts couldn’t be turned off.");
          await existing.unsubscribe();
        }
        setStatus("Wicket alerts are off.");
        return;
      }
      const configuration = await fetch(`${base}/push`, { cache: "no-store" });
      if (!configuration.ok) throw new Error("Wicket alerts aren’t available for this deployment.");
      const { publicKey } = await configuration.json() as { publicKey: string };
      const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKeyBytes(publicKey) });
      const { endpoint, keys } = subscription.toJSON();
      const response = await fanRequest(`${base}/push`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint, keys }) });
      if (!response.ok) throw new Error("Wicket alerts couldn’t be enabled.");
      setStatus("Wicket alerts are on for this match.");
    } catch (problem) { setStatus(problem instanceof Error ? problem.message : "Wicket alerts are unavailable."); }
    finally { setBusy(false); }
  }

  return <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-green-100">
    <button type="button" className="underline disabled:opacity-60" disabled={busy} onClick={() => void update(true)}>Enable wicket alerts</button>
    <button type="button" className="underline disabled:opacity-60" disabled={busy} onClick={() => void update(false)}>Turn off alerts</button>
    {status && <p role="status" className="w-full">{status}</p>}
  </div>;
}
