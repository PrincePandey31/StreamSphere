import { PrismaClient } from "@prisma/client";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { hashPassword, planSeeds } from "../src/domain.js";
import { config, fakeDependencies } from "./helpers.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== "/streamsphere_test")
  throw new Error(
    "TEST_DATABASE_URL must target streamsphere_test. Never run against the development database.",
  );
const db = new PrismaClient({ datasourceUrl: url });
const app = createApp(config, fakeDependencies({ db }), { log: false });
const prefix = "phase1-" + randomUUID();
const password = "Phase1-test-only-Password!";
const email = (key: string) => prefix + "-" + key + "@example.test";
let viewer: { id: string; email: string },
  admin: { id: string; email: string },
  other: { id: string; email: string };
let viewerToken: string, cookie: string, adminToken: string, otherToken: string;
const bearer = (token: string) => "Bearer " + token;
function cookieValue(response: request.Response): string {
  const values = response.headers["set-cookie"] as unknown as string[];
  return values[0]!.split(";")[0]!;
}
beforeAll(async () => {
  for (const plan of planSeeds)
    await db.plan.upsert({ where: { code: plan.code }, create: { ...plan }, update: {} });
  const digest = await hashPassword(password);
  admin = await db.user.create({
    data: {
      email: email("admin"),
      displayName: "Test admin",
      passwordHash: digest,
      role: "ADMIN",
      subscription: { create: { planCode: "FREE" } },
    },
  });
  other = await db.user.create({
    data: {
      email: email("other"),
      displayName: "Other viewer",
      passwordHash: digest,
      subscription: { create: { planCode: "FREE" } },
    },
  });
  const a = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: admin.email, password })
    .expect(200);
  adminToken = a.body.data.accessToken;
  const o = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: other.email, password })
    .expect(200);
  otherToken = o.body.data.accessToken;
});
afterAll(async () => {
  try {
    const users = await db.user.findMany({
      where: { email: { startsWith: prefix } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    await db.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: ids } }, { targetId: { in: ids } }] },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  } finally {
    await db.$disconnect();
  }
});
describe.sequential("PostgreSQL integration with Express", () => {
  it("registers atomically, assigns free plan, hashes password and denies duplicate email", async () => {
    const r = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: email("viewer").toUpperCase(), displayName: "Viewer Test", password })
      .expect(201);
    viewer = r.body.data.user;
    viewerToken = r.body.data.accessToken;
    cookie = cookieValue(r);
    expect(viewer.email).toBe(email("viewer"));
    expect(r.body.data.user.passwordHash).toBeUndefined();
    expect(String(r.headers["set-cookie"])).toContain("HttpOnly");
    expect(String(r.headers["set-cookie"])).toContain("SameSite=Strict");
    const stored = await db.user.findUniqueOrThrow({
      where: { id: viewer.id },
      include: { subscription: true },
    });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored.subscription?.planCode).toBe("FREE");
    await request(app)
      .post("/api/v1/auth/register")
      .send({ email: viewer.email, displayName: "Duplicate", password })
      .expect(409);
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: viewer.email, password: "incorrect" })
      .expect(401);
  });
  it("denies staff operations for viewer and reports free entitlement", async () => {
    await request(app)
      .get("/api/v1/staff/users")
      .set("Authorization", bearer(viewerToken))
      .expect(403);
    const r = await request(app)
      .get("/api/v1/subscriptions/me")
      .set("Authorization", bearer(viewerToken))
      .expect(200);
    expect(r.body.data.entitlement).toMatchObject({
      active: true,
      premiumAccess: false,
      maxDevices: 1,
    });
    await request(app)
      .get("/api/v1/staff/users?pageSize=50")
      .set("Authorization", bearer(adminToken))
      .expect(200);
  });
  it("allows only one concurrent new device and enforces ownership", async () => {
    const payloads = [
      { externalId: randomUUID(), label: "Laptop" },
      { externalId: randomUUID(), label: "Phone" },
    ];
    const results = await Promise.all(
      payloads.map((data) =>
        request(app).post("/api/v1/devices").set("Authorization", bearer(viewerToken)).send(data),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const device = results.find((r) => r.status === 201)!.body.data;
    const same = await request(app)
      .post("/api/v1/devices")
      .set("Authorization", bearer(viewerToken))
      .send({ externalId: device.externalId, label: "Repeat" })
      .expect(200);
    expect(same.body.data.id).toBe(device.id);
    await request(app)
      .delete("/api/v1/devices/" + device.id)
      .set("Authorization", bearer(otherToken))
      .expect(404);
    expect(await db.device.count({ where: { userId: viewer.id, revokedAt: null } })).toBe(1);
  });
  it("rotates refresh credentials; replay commits revocation, invalidates both access tokens", async () => {
    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie)
      .send({})
      .expect(200);
    const token = rotated.body.data.accessToken,
      newCookie = cookieValue(rotated);
    expect(newCookie).not.toBe(cookie);
    await request(app).get("/api/v1/me").set("Authorization", bearer(token)).expect(200);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie).send({}).expect(401);
    await request(app).get("/api/v1/me").set("Authorization", bearer(viewerToken)).expect(401);
    await request(app).get("/api/v1/me").set("Authorization", bearer(token)).expect(401);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", newCookie).send({}).expect(401);
    const audit = await db.auditLog.findFirst({
      where: { actorId: viewer.id, action: "REFRESH_REPLAY_REVOKED" },
    });
    expect(audit).not.toBeNull();
  });
  it("denies an expired subscription and revokes active devices", async () => {
    const r = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: viewer.email, password })
      .expect(200);
    viewerToken = r.body.data.accessToken;
    cookie = cookieValue(r);
    const expired = await request(app)
      .patch("/api/v1/staff/users/" + viewer.id + "/subscription")
      .set("Authorization", bearer(adminToken))
      .send({
        planCode: "PREMIUM",
        status: "ACTIVE",
        expiresAt: new Date(Date.now() - 10000).toISOString(),
      })
      .expect(200);
    expect(expired.body.data.entitlement).toMatchObject({
      active: false,
      premiumAccess: false,
      maxDevices: 0,
    });
    expect(await db.device.count({ where: { userId: viewer.id, revokedAt: null } })).toBe(0);
    await request(app)
      .post("/api/v1/devices")
      .set("Authorization", bearer(viewerToken))
      .send({ externalId: randomUUID(), label: "Tablet" })
      .expect(403);
  });
  it("suspension invalidates current access and refresh; logout revokes other session", async () => {
    await request(app)
      .patch("/api/v1/admin/users/" + viewer.id + "/status")
      .set("Authorization", bearer(adminToken))
      .send({ status: "SUSPENDED" })
      .expect(200);
    await request(app).get("/api/v1/me").set("Authorization", bearer(viewerToken)).expect(401);
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: viewer.email, password })
      .expect(401);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie).send({}).expect(401);
    const o = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: other.email, password })
      .expect(200);
    await request(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookieValue(o))
      .send({})
      .expect(204);
    await request(app)
      .get("/api/v1/me")
      .set("Authorization", bearer(o.body.data.accessToken))
      .expect(401);
  });
  it("enforces DB constraints and hides drafts from published catalog", async () => {
    const category = await db.category.create({ data: { slug: prefix, name: "Test" } });
    try {
      await db.content.create({
        data: {
          slug: prefix + "-draft",
          title: prefix,
          description: "Draft",
          type: "MOVIE",
          categoryId: category.id,
        },
      });
      await db.content.create({
        data: {
          slug: prefix + "-published",
          title: prefix,
          description: "Published",
          type: "MOVIE",
          categoryId: category.id,
          status: "PUBLISHED",
          publishedAt: new Date(),
        },
      });
      const catalog = await request(app)
        .get("/api/v1/catalog")
        .query({ category: prefix })
        .expect(200);
      expect(catalog.body.data.total).toBe(1);
      expect(catalog.body.data.items[0].slug).toContain("-published");
      await expect(
        db.content.create({
          data: {
            slug: prefix + "-invalid",
            title: "Invalid",
            description: "",
            type: "EPISODE",
            categoryId: category.id,
          },
        }),
      ).rejects.toThrow();
      await expect(
        db.plan.create({
          data: {
            code: prefix,
            name: "Invalid",
            pricePaise: -1,
            maxHeight: 480,
            maxDevices: 1,
            maxStreams: 2,
            premiumAccess: false,
          },
        }),
      ).rejects.toThrow();
      await expect(
        db.subscription.update({ where: { userId: viewer.id }, data: { expiresAt: null } }),
      ).rejects.toThrow();
    } finally {
      await db.content.deleteMany({ where: { categoryId: category.id } });
      await db.category.delete({ where: { id: category.id } });
      await db.plan.deleteMany({ where: { code: prefix } });
    }
  });
});
