import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";

const demo = {
  id: "demo",
  title: "Krikbuzz demo match",
  simulated: true,
  status: "scheduled"
} as const;

const store = {
  checkReadiness: vi.fn(async () => {}),
  listMatches: vi.fn(async () => [demo])
};

const app = createApp(store);
afterEach(() => vi.clearAllMocks());
afterAll(() => app.close());

describe("public routes", () => {
  it("returns the exact liveness contract without reaching the database", async () => {
    const response = await app.inject("/api/health");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
    expect(store.checkReadiness).not.toHaveBeenCalled();
  });

  it("returns the stored match directory with live caching disabled", async () => {
    const response = await app.inject("/api/matches");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ matches: [demo] });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("sets readiness to unavailable when the database cannot serve traffic", async () => {
    store.checkReadiness.mockRejectedValueOnce(new Error("database unavailable"));
    const response = await app.inject("/api/ready");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "unavailable" });
  });

  it("keeps database error details out of the match response", async () => {
    store.listMatches.mockRejectedValueOnce(new Error("database unavailable"));
    const response = await app.inject("/api/matches");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: "MATCHES_UNAVAILABLE" });
  });
});
