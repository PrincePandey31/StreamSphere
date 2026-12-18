import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { config, fakeDependencies } from "./helpers.js";
import { randomUUID } from "node:crypto";

const app = createApp(config, fakeDependencies(), { log: false });
describe("Phase 5 perimeter regression", () => {
  it("emits security headers and disables response caching for API data", async () => {
    const response = await request(app).get("/health").expect(200);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBeDefined();
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
  it("does not grant cross-origin access to an unapproved origin", async () => {
    const response = await request(app).get("/health").set("Origin", "https://untrusted.example").expect(200);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    const allowed = await request(app).get("/health").set("Origin", config.WEB_ORIGIN).expect(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
  });
  it("rejects unauthenticated access to payment, analytics and studio routes", async () => {
    for (const path of ["/billing/orders", "/notifications", "/admin/analytics", "/studio/contents", "/recommendations"]) {
      await request(app).get("/api/v1" + path).expect(401);
    }
  });
  it("rejects forged private media signatures before object storage access", async () => {
    await request(app).get("/api/v1/playback/" + randomUUID() + "/media/master.m3u8")
      .query({ exp: Date.now() + 120000, sig: "0".repeat(64) }).expect(403);
  });
});
