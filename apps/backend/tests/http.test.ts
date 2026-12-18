import request from "supertest";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app.js";
import { config, fakeDependencies } from "./helpers.js";
import type { Dependencies } from "../src/infrastructure.js";
describe("API HTTP contract", () => {
  const app = createApp(config, fakeDependencies(), { log: false });
  it("reports liveness and dependency readiness", async () => {
    const result = await request(app).get("/health").expect(200);
    expect(result.body.status).toBe("ok");
    expect(result.headers["x-request-id"]).toBeTruthy();
    expect((await request(app).get("/ready").expect(200)).body.checks).toEqual({
      database: true,
      redis: true,
      storage: true,
    });
  });
  it("reports an unavailable storage dependency", async () => {
    const broken = createApp(
      config,
      fakeDependencies({
        storage: { bucketExists: async () => false } as unknown as Dependencies["storage"],
      }),
      { log: false },
    );
    const result = await request(broken).get("/ready").expect(503);
    expect(result.body.checks.storage).toBe(false);
  });
  it("rejects invalid input and incorrect origin", async () => {
    const invalid = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "bad", password: "short", displayName: "a" })
      .expect(400);
    expect(invalid.body.error.code).toBe("INVALID_INPUT");
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "https://other.example")
      .send({})
      .expect(403);
    await request(app).post("/api/v1/auth/logout").type("text").send("hello").expect(415);
  });
  it("rejects authorization before accessing protected records", async () => {
    await request(app).get("/api/v1/me").expect(401);
    await request(app).get("/api/v1/staff/users").set("Authorization", "Bearer fake").expect(401);
  });
  it("handles unknown routes, invalid JSON, and rate-limit outages safely", async () => {
    await request(app).get("/not-a-route").expect(404);
    await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{")
      .expect(400);
    const broken = createApp(
      config,
      fakeDependencies({
        redis: {
          eval: async () => {
            throw new Error("secret");
          },
        } as unknown as Dependencies["redis"],
      }),
      { log: false },
    );
    const result = await request(broken)
      .post("/api/v1/auth/login")
      .send({ email: "x@example.org", password: "x" })
      .expect(503);
    expect(JSON.stringify(result.body)).not.toContain("secret");
  });
  it("returns 429 when rate budget is exhausted", async () => {
    const limited = createApp(
      config,
      fakeDependencies({ redis: { eval: async () => 31 } as unknown as Dependencies["redis"] }),
      { log: false },
    );
    await request(limited)
      .post("/api/v1/auth/login")
      .send({ email: "x@example.org", password: "x" })
      .expect(429);
  });
});

it("sends signed path-style S3 requests for bucket bootstrap and privacy policy", async () => {
  const { createServer } = await import("node:http");
  const { createDependencies } = await import("../src/infrastructure.js");
  let exists = false;
  const calls: Array<{ method: string | undefined; url: string | undefined; signed: boolean }> = [];
  const server = createServer((req, res) => {
    calls.push({
      method: req.method,
      url: req.url,
      signed: (req.headers.authorization ?? "").startsWith("AWS4-HMAC-SHA256"),
    });
    if (req.method === "HEAD") {
      res.writeHead(exists ? 200 : 404);
      res.end();
      return;
    }
    if (req.method === "PUT") {
      exists = true;
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(405);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test HTTP server failed.");
  const deps = createDependencies({ ...config, STORAGE_PORT: address.port });
  try {
    expect(await deps.storage.bucketExists(config.STORAGE_BUCKET)).toBe(false);
    await deps.storage.makeBucket(config.STORAGE_BUCKET);
    await deps.storage.makePrivate(config.STORAGE_BUCKET);
    expect(await deps.storage.bucketExists(config.STORAGE_BUCKET)).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(["HEAD", "PUT", "DELETE", "HEAD"]);
    expect(calls.every((c) => c.signed && c.url?.startsWith("/" + config.STORAGE_BUCKET))).toBe(
      true,
    );
    expect(calls[2]?.url).toContain("policy");
  } finally {
    deps.redis.disconnect();
    deps.storage.destroy();
    await deps.db.$disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
