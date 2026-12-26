import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { containsProfanity, audienceKey, ballChannel, roomChannel, type RoomEvent } from "@krikbuzz/contracts";
import type { MatchStore } from "@krikbuzz/db";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { WebSocket, WebSocketServer } from "ws";

import { matchIdPattern, parseCursor, replayBalls } from "./replay.js";

type Frame = { seq: number; json: string };
type Viewer = { socket: WebSocket; last: number; pending: Frame[] | null };
type Room = {
  ready: Promise<number | undefined>;
  viewers: Set<Viewer>;
  watching: Set<Viewer>;
  lastPublished: number;
  auxiliary: Set<WebSocket>;
  recent: Frame[];
  head: number;
  target: number;
  advancing: boolean;
};

const backlogBytes = 512 * 1024;
const historyWindow = 256;

function send(socket: WebSocket, json: string, callback?: (error?: Error) => void) {
  if (socket.readyState !== WebSocket.OPEN) return false;
  if (socket.bufferedAmount > backlogBytes) {
    socket.close(1013, "Slow connection");
    return false;
  }
  socket.send(json, callback ?? ((error) => { if (error) socket.terminate(); }));
  return true;
}

export function registerHub(app: FastifyInstance, store: MatchStore, redis: Redis, namespace: string, origins: ReadonlySet<string>) {
  const subscriber = redis.duplicate({ lazyConnect: true });
  const hubId = randomUUID();
  const server = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 2_048 });
  const rooms = new Map<string, Room>();
  const alive = new WeakSet<WebSocket>();
  const callerLimits = new Map<string, { count: number; until: number }>();
  let coldReplays = 0;
  let checking = false;
  let stopped = false;

  function roomFor(id: string) {
    const existing = rooms.get(id);
    if (existing) return existing;
    const room: Room = { head: 0, target: 0, advancing: false, recent: [], viewers: new Set(), auxiliary: new Set(),
      watching: new Set(), lastPublished: 0, ready: store.head(id).then((head) => {
        if (head !== undefined) room.head = head;
        return head;
      }) };
    rooms.set(id, room);
    return room;
  }

  function release(id: string, room: Room) {
    if (!room.viewers.size && !room.auxiliary.size && rooms.get(id) === room) rooms.delete(id);
  }

  // Each hub owns one expiring entry per match so closing a tab cannot clear another hub's audience.
  function publishPresence(id: string, room: Room, transition: boolean) {
    const now = Date.now();
    if (redis.status !== "ready" || (!transition && now - room.lastPublished < 2_000)) return;
    room.lastPublished = now;
    const key = audienceKey(namespace, id);
    // Only the browser can renew this lease. A frozen tab or lost close frame expires naturally.
    void redis.pipeline().zremrangebyscore(key, "-inf", now).zadd(key, now + 10_000, hubId)
      .expire(key, 10).exec().catch(() => undefined);
  }

  function dispatch(viewer: Viewer, frame: Frame) {
    if (frame.seq <= viewer.last) return;
    if (viewer.pending) {
      if (viewer.pending.length >= historyWindow * 2) viewer.socket.close(1013, "Replay is behind");
      else viewer.pending.push(frame);
      return;
    }
    if (frame.seq !== viewer.last + 1) viewer.socket.close(1013, "Resume from last delivery");
    else if (send(viewer.socket, frame.json)) viewer.last = frame.seq;
  }

  async function advance(id: string, room: Room, head: number) {
    room.target = Math.max(room.target, head);
    if (room.advancing || !room.viewers.size || stopped) return;
    room.advancing = true;
    try {
      if (await room.ready === undefined) return;
      while (room.head < room.target && room.viewers.size && !stopped) {
        const target = room.target;
        for await (const event of replayBalls(store, id, room.head, target)) {
          if (!room.viewers.size || stopped) break;
          const frame = { seq: event.seq, json: JSON.stringify(event) };
          room.recent.push(frame);
          if (room.recent.length > historyWindow) room.recent.shift();
          room.head = event.seq;
          for (const viewer of room.viewers) dispatch(viewer, frame);
        }
      }
    } catch (error) {
      app.log.warn({ matchId: id, type: error instanceof Error ? error.name : "Unknown" }, "WebSocket room will retry delivery sync");
    } finally {
      room.advancing = false;
    }
  }

  async function catchUp(socket: WebSocket, id: string, room: Room, viewer: Viewer) {
    async function write(frame: Frame) {
      await new Promise<void>((resolve, reject) => {
        if (!send(socket, frame.json, (error) => error ? reject(error) : resolve())) reject(new Error("Socket closed"));
      });
      viewer.last = frame.seq;
    }

    const initial = await room.ready;
    const head = initial === undefined ? undefined : await store.head(id);
    if (head === undefined) { socket.close(4404, "Match not found"); return; }
    if (viewer.last > head) { socket.close(4409, "Cursor is ahead of match"); return; }
    if (viewer.last < head) {
      const available = room.recent.filter((frame) => frame.seq > viewer.last && frame.seq <= head);
      if (available.length === head - viewer.last && available[0]?.seq === viewer.last + 1) {
        for (const frame of available) await write(frame);
      } else {
        if (coldReplays >= 64) { socket.close(1013, "Replay busy"); return; }
        coldReplays++;
        try {
          for await (const event of replayBalls(store, id, viewer.last, head)) {
            await write({ seq: event.seq, json: JSON.stringify(event) });
          }
        } finally {
          coldReplays--;
        }
      }
    }

    // Both queues use the same cursor, so buffered live events cannot overtake replay.
    const pending = viewer.pending ?? [];
    viewer.pending = null;
    for (const frame of pending) dispatch(viewer, frame);
    void advance(id, room, head);
  }

  const ballPrefix = ballChannel(namespace, "");
  const roomPrefix = roomChannel(namespace, "");
  subscriber.on("pmessage", (_pattern, channel, message) => {
    const balls = channel.startsWith(ballPrefix);
    const id = channel.slice((balls ? ballPrefix : roomPrefix).length);
    const room = rooms.get(id);
    if (!room) return;
    try {
      const packet = JSON.parse(message) as { type: "ball"; seq: number } | RoomEvent;
      if (packet.type === "chat" && containsProfanity(packet.message.text)) return;
      if (balls && packet.type === "ball" && Number.isSafeInteger(packet.seq)) void advance(id, room, packet.seq);
      else if (!balls && packet.type !== "ball") for (const socket of room.auxiliary) send(socket, message);
    } catch {
      app.log.warn("Invalid match notification discarded");
    }
  });
  subscriber.on("ready", () => {
    void subscriber.psubscribe(`${ballPrefix}*`, `${roomPrefix}*`).catch(() => undefined);
  });
  subscriber.on("error", () => app.log.warn("Realtime notifications unavailable; database recovery remains active"));
  if (subscriber.status === "wait") void subscriber.connect().catch(() => undefined);

  const reconcile = setInterval(() => {
    if (stopped || checking) return;
    const active = [...rooms].filter(([, room]) => room.viewers.size > 0).map(([id]) => id);
    if (!active.length) return;
    checking = true;
    void (async () => {
      try {
        for (let index = 0; index < active.length; index += 200) {
          for (const { id, head } of await store.heads(active.slice(index, index + 200))) {
            const room = rooms.get(id);
            if (room) void advance(id, room, head);
          }
        }
      } catch (error) {
        app.log.warn({ type: error instanceof Error ? error.name : "Unknown" }, "WebSocket reconciliation will retry");
      } finally {
        checking = false;
      }
    })();
  }, 225);

  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [ip, limit] of callerLimits) if (limit.until <= now) callerLimits.delete(ip);
    for (const socket of server.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
  }, 15_000);

  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const reject = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    let url: URL;
    try { url = new URL(request.url ?? "/", "http://localhost"); }
    catch { reject("400 Bad Request"); return; }
    if (url.pathname !== "/ws" && url.pathname !== "/ws/room") { reject("404 Not Found"); return; }
    if (stopped || server.clients.size >= 5_000) { reject("503 Service Unavailable"); return; }
    const origin = request.headers.origin;
    if (origin && !origins.has(origin)) { reject("403 Forbidden"); return; }
    const matchId = url.searchParams.get("matchId") ?? "";
    const since = parseCursor(url.searchParams.get("since"));
    if (!matchIdPattern.test(matchId) || since === undefined) { reject("400 Bad Request"); return; }
    const ip = request.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const rate = callerLimits.get(ip);
    if (rate && rate.until > now) {
      if (++rate.count > 240) { reject("429 Too Many Requests"); return; }
    } else {
      if (callerLimits.size >= 10_000) { reject("503 Service Unavailable"); return; }
      callerLimits.set(ip, { count: 1, until: now + 60_000 });
    }

    server.handleUpgrade(request, socket, head, (ws) => {
      alive.add(ws);
      ws.on("pong", () => alive.add(ws));
      ws.on("error", () => ws.terminate());
      const room = roomFor(matchId);
      if (url.pathname === "/ws/room") {
        room.auxiliary.add(ws);
        ws.once("close", () => { room.auxiliary.delete(ws); release(matchId, room); });
        void room.ready.then((matchHead) => {
          if (matchHead === undefined) ws.close(4404, "Match not found");
        }).catch(() => ws.close(1011, "Match unavailable"));
      } else {
        const viewer: Viewer = { socket: ws, last: since, pending: [] };
        room.viewers.add(viewer);
        let visible = false;
        function updatePresence() {
          const wasActive = room.watching.size > 0;
          if (visible && ws.readyState === WebSocket.OPEN && viewer.pending === null) room.watching.add(viewer);
          else room.watching.delete(viewer);
          const changed = wasActive !== (room.watching.size > 0);
          if (changed || room.watching.has(viewer)) publishPresence(matchId, room, changed);
        }
        ws.on("message", (data, binary) => {
          if (binary || !Buffer.isBuffer(data) || data.length > 7) return;
          const state = data.toString();
          if (state !== "visible" && state !== "hidden") return;
          visible = state === "visible";
          updatePresence();
        });
        ws.once("close", () => {
          visible = false;
          room.viewers.delete(viewer);
          updatePresence();
          release(matchId, room);
        });
        void catchUp(ws, matchId, room, viewer).then(updatePresence).catch(() => ws.close(1013, "Retry delivery replay"));
      }
    });
  }

  app.server.on("upgrade", upgrade);
  app.addHook("preClose", async () => {
    stopped = true;
    clearInterval(reconcile);
    clearInterval(heartbeat);
    app.server.off("upgrade", upgrade);
    for (const socket of server.clients) socket.terminate();
    server.close();
    subscriber.disconnect();
  });
}
