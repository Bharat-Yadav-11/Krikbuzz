"use client";

import type { BallEvent, MatchSnapshot, PredictionTarget, RoomEvent } from "@krikbuzz/contracts";
import { useEffect, useRef, useState } from "react";

function targetAfter(ball: BallEvent): PredictionTarget | null {
  if (ball.score.result) return { run: ball.run + 1, innings: 1, over: 1 };
  if (ball.score.inningsComplete) return { run: ball.run, innings: 2, over: 1 };
  return ball.over === 20 ? null : { run: ball.run, innings: ball.innings, over: ball.over + 1 };
}

function socketUrl(origin: string, path: string, id: string) {
  const url = new URL(path, origin);
  url.searchParams.set("matchId", id);
  return url;
}

function closeFeed(socket?: WebSocket) {
  if (!socket) return;
  if (socket.readyState === WebSocket.CONNECTING) {
    socket.onopen = () => socket.close();
  } else if (socket.readyState === WebSocket.OPEN) socket.close();
}

type Connection = "Connecting" | "Live connection" | "Reconnecting" | "Offline";

export function useLiveMatch(initial: MatchSnapshot, origin: string) {
  const [snapshot, setSnapshot] = useState(initial);
  const [connection, setConnection] = useState<Connection>("Connecting");
  const cursor = useRef(initial.head);
  const id = initial.match.id;

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const controller = new AbortController();

    function schedule() {
      if (stopped || timer) return;
      setConnection(navigator.onLine ? "Reconnecting" : "Offline");
      if (!navigator.onLine) return;
      const delay = Math.min(8_000, 250 * 2 ** Math.min(failures++, 5)) + Math.random() * 250;
      timer = setTimeout(() => { timer = undefined; connect(); }, delay);
    }

    async function restore() {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(id)}/snapshot`, { cache: "no-store", signal: controller.signal });
        if (!response.ok || stopped) return;
        const fresh = await response.json() as MatchSnapshot;
        if (stopped) return;
        cursor.current = fresh.head;
        setSnapshot(fresh);
      } catch {
        // Reconnect can retry once the API is available.
      }
    }

    function connect() {
      if (stopped || socket) return;
      if (!navigator.onLine) { setConnection("Offline"); return; }
      const url = socketUrl(origin, "/ws", id);
      url.searchParams.set("since", String(cursor.current));
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => {
        if (stopped) return;
        setConnection("Live connection");
        reportVisibility();
      };
      ws.onmessage = ({ data }) => {
        if (stopped) return;
        let ball: BallEvent;
        try { ball = JSON.parse(String(data)) as BallEvent; }
        catch { ws.close(); return; }
        if (ball.type !== "ball" || !Number.isSafeInteger(ball.seq) || !ball.score) { ws.close(); return; }
        if (ball.seq <= cursor.current) return;
        if (ball.seq !== cursor.current + 1) { ws.close(); return; }
        cursor.current = ball.seq;
        failures = 0;
        setSnapshot((previous) => ({ ...previous, head: ball.seq, score: ball.score,
          predictionTarget: targetAfter(ball), match: { ...previous.match, status: "live" },
          balls: [...(previous.score?.run === ball.run ? previous.balls : []), ball].slice(-24) }));
      };
      ws.onclose = ({ code }) => {
        socket = undefined;
        if (code === 4409) void restore().finally(schedule);
        else schedule();
      };
    }

    function reportVisibility() {
      if (socket?.readyState === WebSocket.OPEN) socket.send(document.hidden ? "hidden" : "visible");
    }
    function offline() { setConnection("Offline"); closeFeed(socket); }
    function online() { if (timer) clearTimeout(timer); timer = undefined; connect(); }
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    const heartbeat = setInterval(() => { if (!document.hidden) reportVisibility(); }, 3_000);
    function leave() { if (socket?.readyState === WebSocket.OPEN) socket.send("hidden"); }
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", reportVisibility);
    document.addEventListener("visibilitychange", reportVisibility);
    const startup = setTimeout(connect, 0);
    return () => {
      stopped = true;
      clearTimeout(startup);
      controller.abort();
      if (timer) clearTimeout(timer);
      closeFeed(socket);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      clearInterval(heartbeat);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", reportVisibility);
      document.removeEventListener("visibilitychange", reportVisibility);
    };
  }, [id, origin]);

  return { snapshot, connection };
}

export function useRoom(id: string, origin: string, onEvent: (event: RoomEvent) => void, onOpen: () => void) {
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;
    let failures = 0;
    function connect() {
      if (stopped) return;
      if (!navigator.onLine || socket) return;
      const ws = new WebSocket(socketUrl(origin, "/ws/room", id));
      socket = ws;
      ws.onopen = () => {
        if (stopped) return;
        failures = 0;
        onOpen();
      };
      ws.onmessage = (message) => {
        if (stopped) return;
        try { onEvent(JSON.parse(String(message.data)) as RoomEvent); }
        catch { ws.close(); }
      };
      ws.onclose = () => {
        socket = undefined;
        if (stopped || !navigator.onLine) return;
        const delay = Math.min(10_000, 500 * 2 ** Math.min(failures++, 5));
        timer = setTimeout(connect, delay + Math.random() * 300);
      };
    }
    function online() { clearTimeout(timer); connect(); }
    function offline() { clearTimeout(timer); closeFeed(socket); }
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    timer = setTimeout(connect, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      closeFeed(socket);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [id, origin, onEvent, onOpen]);
}
