import { PrismaClient } from "@prisma/client";
import { beforeAll, afterAll, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { hashPassword, planSeeds } from "../src/domain.js";
import { config, fakeDependencies } from "./helpers.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== "/streamsphere_test")
  throw new Error("Use isolated streamsphere_test database.");
const db = new PrismaClient({ datasourceUrl: url }),
  deps = fakeDependencies({ db });
const app = createApp(config, deps, { log: false });
const prefix = "phase4-" + randomUUID(),
  password = "Phase4-test-password!123",
  users: { id: string; token: string }[] = [];
const v = "/api/v1";
const header = (index: number) => "Bearer " + users[index]!.token;
const orderPath = v + "/billing/orders";
async function order(planCode: string, key = randomUUID(), status = 201) {
  return (
    await request(app)
      .post(orderPath)
      .set("Authorization", header(0))
      .send({ planCode, requestKey: key })
      .expect(status)
  ).body.data;
}
async function settle(id: string, outcome: string, index = 0, status = 200) {
  return (
    await request(app)
      .post(orderPath + "/" + id + "/simulate")
      .set("Authorization", header(index))
      .send({ outcome })
      .expect(status)
  ).body.data;
}
beforeAll(async () => {
  for (const plan of planSeeds)
    await db.plan.upsert({ where: { code: plan.code }, create: { ...plan }, update: {} });
  const digest = await hashPassword(password);
  for (const [i, role] of ["VIEWER", "VIEWER", "ADMIN"].entries()) {
    const email = prefix + "-" + i + "@example.test";
    const u = await db.user.create({
      data: {
        email,
        displayName: "Phase 4 test",
        passwordHash: digest,
        role: role === "ADMIN" ? "ADMIN" : "VIEWER",
        subscription: { create: { planCode: "FREE" } },
      },
    });
    const login = await request(app)
      .post(v + "/auth/login")
      .send({ email, password })
      .expect(200);
    users.push({ id: u.id, token: login.body.data.accessToken });
  }
});
afterAll(async () => {
  try {
    await db.playbackSession.deleteMany({ where: { user: { email: { startsWith: prefix } } } });
    await db.user.deleteMany({ where: { email: { startsWith: prefix } } });
    await db.content.deleteMany({ where: { slug: { startsWith: prefix } } });
    await db.category.deleteMany({ where: { slug: { startsWith: prefix } } });
  } finally {
    await db.$disconnect();
  }
});
it("filters recommendations, learns from a viewer's own history and supports cold start", async () => {
  const science = await db.category.create({
    data: { slug: prefix + "-science", name: "Science test" },
  });
  const other = await db.category.create({ data: { slug: prefix + "-other", name: "Other test" } });
  async function create(
    suffix: string,
    categoryId: string,
    accessTier: "FREE" | "PREMIUM" = "FREE",
    status: "PUBLISHED" | "DRAFT" = "PUBLISHED",
  ) {
    return db.content.create({
      data: {
        slug: prefix + suffix,
        title: prefix + suffix,
        description: "Synthetic science category test",
        type: "MOVIE",
        categoryId,
        accessTier,
        status,
        publishedAt: status === "PUBLISHED" ? new Date() : null,
      },
    });
  }
  const viewed = await create("-viewed", science.id),
    similar = await create("-similar", science.id),
    premium = await create("-premium", science.id, "PREMIUM"),
    draft = await create("-draft", science.id, "FREE", "DRAFT");
  await create("-other", other.id);
  await request(app)
    .get(v + "/recommendations")
    .expect(401);
  const cold = (
    await request(app)
      .get(v + "/recommendations")
      .set("Authorization", header(0))
      .expect(200)
  ).body.data;
  expect(cold.strategy).toBe("cold-start");
  await db.watchProgress.create({
    data: { userId: users[0]!.id, contentId: viewed.id, positionMs: 1000, revision: 1 },
  });
  const rec = (
    await request(app)
      .get(v + "/recommendations")
      .set("Authorization", header(0))
      .expect(200)
  ).body.data;
  expect(rec.strategy).toBe("content-based");
  expect(rec.items[0].content.id).toBe(similar.id);
  for (const excluded of [viewed, premium, draft])
    expect(rec.items.map((r: { content: { id: string } }) => r.content.id)).not.toContain(
      excluded.id,
    );
  const separate = (
    await request(app)
      .get(v + "/recommendations")
      .set("Authorization", header(1))
      .expect(200)
  ).body.data;
  expect(separate.strategy).toBe("cold-start");
});
it("creates server-priced sandbox orders idempotently and protects ownership and disabled mode", async () => {
  const key = randomUUID();
  const create = () =>
    request(app)
      .post(orderPath)
      .set("Authorization", header(0))
      .send({ planCode: "BASIC", requestKey: key });
  const results = await Promise.all([create(), create()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  const first = results[0]!.body.data;
  expect(first.id).toBe(results[1]!.body.data.id);
  expect(first.amountPaise).toBe(9900);
  await order("PREMIUM", key, 409);
  await request(app)
    .post(orderPath)
    .set("Authorization", header(0))
    .send({ planCode: "BASIC", requestKey: randomUUID(), amountPaise: 1 })
    .expect(400);
  await settle(first.id, "SUCCEEDED", 1, 404);
  const invalid = createApp({ ...config, SANDBOX_PAYMENTS_ENABLED: false }, deps, { log: false });
  await request(invalid)
    .post(orderPath)
    .set("Authorization", header(0))
    .send({ planCode: "BASIC", requestKey: randomUUID() })
    .expect(503);
  expect(
    (await request(invalid).get(orderPath).set("Authorization", header(0)).expect(200)).body.data
      .enabled,
  ).toBe(false);
  const failed = await settle(first.id, "FAILED");
  expect(failed.status).toBe("FAILED");
  expect((await settle(first.id, "FAILED")).id).toBe(first.id);
  await settle(first.id, "SUCCEEDED", 0, 409);
  expect(
    (await db.subscription.findUniqueOrThrow({ where: { userId: users[0]!.id } })).planCode,
  ).toBe("FREE");
  expect(await db.emailCapture.count({ where: { paymentId: first.id } })).toBe(1);
  expect(
    (
      await request(app)
        .get(v + "/notifications")
        .set("Authorization", header(1))
        .expect(200)
    ).body.data.items,
  ).toHaveLength(0);
});
it("settles a paid order once, renews correctly, revokes excess devices on plan switch, and captures receipts", async () => {
  const premium = await order("PREMIUM");
  const settled = await Promise.all([
    settle(premium.id, "SUCCEEDED"),
    settle(premium.id, "SUCCEEDED"),
  ]);
  expect(settled[0].subscriptionExpiresAt).toBe(settled[1].subscriptionExpiresAt);
  expect(await db.emailCapture.count({ where: { paymentId: premium.id } })).toBe(1);
  const sub = await db.subscription.findUniqueOrThrow({ where: { userId: users[0]!.id } });
  expect(sub.planCode).toBe("PREMIUM");
  expect(sub.expiresAt!.toISOString()).toBe(settled[0].subscriptionExpiresAt);
  const renewal = await settle((await order("PREMIUM")).id, "SUCCEEDED");
  expect(Date.parse(renewal.subscriptionExpiresAt) - sub.expiresAt!.getTime()).toBe(30 * 86400000);
  for (let n = 0; n < 4; n++)
    await db.device.create({
      data: { userId: users[0]!.id, externalId: randomUUID(), label: "device " + n },
    });
  const basic = await settle((await order("BASIC")).id, "SUCCEEDED");
  expect(basic.status).toBe("SUCCEEDED");
  expect(await db.device.count({ where: { userId: users[0]!.id, revokedAt: null } })).toBe(2);
  const after = await db.subscription.findUniqueOrThrow({ where: { userId: users[0]!.id } });
  expect(after.planCode).toBe("BASIC");
  expect(after.expiresAt!.getTime() - after.startsAt.getTime()).toBe(30 * 86400000);
  const expired = await order("ULTIMATE");
  await db.sandboxPayment.update({
    where: { id: expired.id },
    data: { createdAt: new Date(Date.now() - 3600000), expiresAt: new Date(Date.now() - 1000) },
  });
  expect((await settle(expired.id, "SUCCEEDED")).status).toBe("EXPIRED");
  expect(
    (await db.subscription.findUniqueOrThrow({ where: { userId: users[0]!.id } })).planCode,
  ).toBe("BASIC");
  const messages = (
    await request(app)
      .get(v + "/notifications")
      .set("Authorization", header(0))
      .expect(200)
  ).body.data;
  expect(messages.transport).toBe("LOCAL_EMAIL_CAPTURE");
  expect(messages.items).toHaveLength(4);
  expect(
    messages.items.every((m: { body: string }) => m.body.includes("no money was charged")),
  ).toBe(true);
  await request(app)
    .get(v + "/admin/analytics")
    .set("Authorization", header(0))
    .expect(403);
  const stats = (
    await request(app)
      .get(v + "/admin/analytics?days=7")
      .set("Authorization", header(2))
      .expect(200)
  ).body.data;
  expect(stats.daily).toHaveLength(7);
  expect(stats.sandbox.successfulPayments).toBeGreaterThanOrEqual(3);
  expect(stats.sandbox.amountPaise).toBeGreaterThanOrEqual(49700);
  await request(app)
    .get(v + "/admin/analytics?days=999")
    .set("Authorization", header(2))
    .expect(400);
});

it("aggregates playback starts, distinct viewers, and reported completions by UTC day", async () => {
  const content = await db.content.findUniqueOrThrow({ where: { slug: prefix + "-similar" } });
  const userId = users[0]!.id;
  const auth = await db.authSession.findFirstOrThrow({ where: { userId } });
  const device = await db.device.findFirstOrThrow({ where: { userId, revokedAt: null } });
  const now = new Date(),
    createdAt = new Date(now.getTime() - 1000),
    expiresAt = new Date(now.getTime() + 60000);
  await db.playbackSession.createMany({
    data: [
      {
        userId,
        contentId: content.id,
        deviceId: device.id,
        authId: auth.id,
        createdAt,
        expiresAt,
        status: "ENDED",
        completedAt: now,
      },
      {
        userId,
        contentId: content.id,
        deviceId: device.id,
        authId: auth.id,
        createdAt,
        expiresAt,
        status: "ACTIVE",
      },
    ],
  });
  const stats = (
    await request(app)
      .get(v + "/admin/analytics?days=7")
      .set("Authorization", header(2))
      .expect(200)
  ).body.data;
  expect(stats.starts).toBeGreaterThanOrEqual(2);
  expect(stats.viewers).toBeGreaterThanOrEqual(1);
  expect(stats.completed).toBeGreaterThanOrEqual(1);
  expect(stats.openSessions).toBeGreaterThanOrEqual(1);
  const top = stats.top.find((t: { id: string }) => t.id === content.id);
  expect(top.starts).toBe(2);
  expect(top.completed).toBe(1);
  expect(stats.daily.reduce((n: number, d: { starts: number }) => n + d.starts, 0)).toBe(
    stats.starts,
  );
});
