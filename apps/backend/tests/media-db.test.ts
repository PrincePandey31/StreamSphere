import { PrismaClient } from "@prisma/client";
import { beforeAll, afterAll, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/domain.js";
import { claimJob, processNext } from "../src/queue.js";
import { config, fakeDependencies } from "./helpers.js";
import type { Dependencies } from "../src/infrastructure.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== "/streamsphere_test")
  throw new Error("Use isolated streamsphere_test database.");
const db = new PrismaClient({ datasourceUrl: url });
const prefix = "p2-" + randomUUID(),
  password = "Test-only-password!123";
const map = new Map<string, Buffer>();
const deps = fakeDependencies({
  db,
  storage: {
    put: async (_bucket: string, key: string, body: Buffer) => {
      map.set(key, Buffer.from(body));
    },
    get: async (_bucket: string, key: string) => {
      const b = map.get(key);
      if (!b) throw new Error();
      return b;
    },
    remove: async (_bucket: string, key: string) => {
      map.delete(key);
    },
  } as unknown as Dependencies["storage"],
});
const app = createApp(config, deps, { log: false }),
  v = "/api/v1/studio";
let editor: string,
  operator: string,
  viewer: string,
  categoryId: string,
  contentId: string,
  dir: string;
const auth = (token: string) => "Bearer " + token;
beforeAll(async () => {
  for (const [role, save] of [
    [
      "CONTENT_EDITOR",
      (t: string) => {
        editor = t;
      },
    ],
    [
      "MEDIA_OPS",
      (t: string) => {
        operator = t;
      },
    ],
    [
      "VIEWER",
      (t: string) => {
        viewer = t;
      },
    ],
  ] as const) {
    const email = prefix + "-" + role.toLowerCase() + "@example.test";
    await db.user.create({
      data: { email, displayName: "Media test", passwordHash: await hashPassword(password), role },
    });
    const result = await request(app)
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    save(result.body.data.accessToken);
  }
  dir = await mkdtemp(join(tmpdir(), "streamsphere-test-"));
});
afterAll(async () => {
  try {
    await db.playbackSession.deleteMany({ where: { content: { slug: { startsWith: prefix } } } });
    await db.playlistItem.deleteMany({ where: { content: { slug: { startsWith: prefix } } } });
    const assets = await db.mediaAsset.findMany({
      where: { content: { slug: { startsWith: prefix } } },
      select: { id: true },
    });
    await db.processingJob.deleteMany({ where: { assetId: { in: assets.map((a) => a.id) } } });
    await db.mediaAsset.deleteMany({ where: { id: { in: assets.map((a) => a.id) } } });
    await db.content.deleteMany({ where: { slug: { startsWith: prefix } } });
    await db.category.deleteMany({ where: { slug: prefix } });
    await db.user.deleteMany({ where: { email: { startsWith: prefix } } });
    if (dir) await rm(dir, { recursive: true, force: true });
  } finally {
    await db.$disconnect();
  }
});
it("enforces roles, creates draft, queues private upload, processes real HLS and publishes", async () => {
  await request(app)
    .get(v + "/contents")
    .set("Authorization", auth(viewer))
    .expect(403);
  await request(app)
    .post(v + "/categories")
    .set("Authorization", auth(operator))
    .send({ slug: prefix, name: "Media test" })
    .expect(403);
  categoryId = (
    await request(app)
      .post(v + "/categories")
      .set("Authorization", auth(editor))
      .send({ slug: prefix, name: "Media test" })
      .expect(201)
  ).body.data.id;
  contentId = (
    await request(app)
      .post(v + "/contents")
      .set("Authorization", auth(editor))
      .send({
        slug: prefix,
        title: "Media test " + prefix,
        description: "Synthetic",
        type: "MOVIE",
        accessTier: "FREE",
        categoryId,
      })
      .expect(201)
  ).body.data.id;
  const pub = v + "/contents/" + contentId + "/publication",
    upload = v + "/contents/" + contentId + "/assets";
  await request(app)
    .patch(pub)
    .set("Authorization", auth(editor))
    .send({ status: "PUBLISHED" })
    .expect(409);
  await request(app)
    .post(upload)
    .set("Authorization", auth(editor))
    .type("video/mp4")
    .send(Buffer.from("0000ftyp0000"))
    .expect(403);
  await request(app)
    .post(upload)
    .set("Authorization", auth(operator))
    .type("video/mp4")
    .send(Buffer.from("invalid"))
    .expect(400);
  const fixture = join(dir, "fixture.mp4");
  execFileSync(
    process.env.FFMPEG_PATH || "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=25",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-pix_fmt",
      "yuv420p",
      fixture,
    ],
    { timeout: 30000 },
  );
  const bytes = await readFile(fixture);
  const original = await request(app)
    .post(upload)
    .set("Authorization", auth(operator))
    .type("video/mp4")
    .send(bytes)
    .expect(201);
  const duplicate = await request(app)
    .post(upload)
    .set("Authorization", auth(operator))
    .type("video/mp4")
    .send(bytes)
    .expect(200);
  expect(duplicate.body.data.id).toBe(original.body.data.id);
  expect(map.size).toBe(1);
  expect(await processNext(config, deps)).toBe(true);
  const asset = await db.mediaAsset.findUniqueOrThrow({
    where: { id: original.body.data.id },
    include: { renditions: true, thumbnails: true, jobs: true },
  });
  expect(asset.status).toBe("READY");
  expect(asset.renditions.map((r) => r.height)).toEqual([360]);
  expect(asset.thumbnails).toHaveLength(1);
  expect(asset.jobs[0]?.status).toBe("SUCCEEDED");
  expect(map.get(asset.masterKey!)?.toString()).toContain("v360.m3u8");
  expect([...map.keys()].some((key) => key.endsWith(".ts"))).toBe(true);
  await request(app)
    .patch(pub)
    .set("Authorization", auth(editor))
    .send({ status: "PUBLISHED" })
    .expect(200);
  const catalog = await request(app).get("/api/v1/catalog").query({ q: prefix }).expect(200);
  expect(catalog.body.data.total).toBe(1);
  expect(JSON.stringify(catalog.body)).not.toContain("processed/");
  const who = await db.user.findUniqueOrThrow({
    where: { email: prefix + "-viewer@example.test" },
  });
  const plan = {
    code: "FREE",
    name: "Free",
    pricePaise: 0,
    maxHeight: 480,
    maxDevices: 1,
    maxStreams: 1,
    premiumAccess: false,
  };
  await db.plan.upsert({ where: { code: "FREE" }, create: plan, update: {} });
  await db.subscription.create({ data: { userId: who.id, planCode: "FREE" } });
  const device = await db.device.create({
    data: { userId: who.id, externalId: randomUUID(), label: "tester" },
  });
  const start = () =>
    request(app)
      .post("/api/v1/playback")
      .set("Authorization", auth(viewer))
      .send({ contentId, deviceId: device.id });
  await db.content.update({ where: { id: contentId }, data: { accessTier: "PREMIUM" } });
  await start().expect(403);
  await db.content.update({ where: { id: contentId }, data: { accessTier: "FREE" } });
  const attempts = await Promise.all([start(), start()]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  const stream = attempts.find((r) => r.status === 200)!.body.data;
  const master = await request(app).get(stream.url).expect(200);
  const variant = master.text.split("\n").find((s: string) => s.startsWith("/"));
  const playlist = await request(app).get(variant!).expect(200);
  const segment = playlist.text.split("\n").find((s: string) => s.startsWith("/"));
  await request(app).get(segment!).expect(200);
  await request(app)
    .get(segment + "a")
    .expect(403);
  const save = () =>
    request(app)
      .put("/api/v1/playback/" + stream.id + "/progress")
      .set("Authorization", auth(viewer))
      .send({ positionMs: 700, revision: 0 });
  await save().expect(200);
  await save().expect(409);
  const list = (
    await request(app)
      .post("/api/v1/playlists")
      .set("Authorization", auth(viewer))
      .send({ name: "Favorites" })
      .expect(200)
  ).body.data;
  const item = "/api/v1/playlists/" + list.id + "/items/" + contentId;
  await request(app).put(item).set("Authorization", auth(editor)).expect(404);
  await request(app).put(item).set("Authorization", auth(viewer)).expect(204);
  await request(app).delete(item).set("Authorization", auth(viewer)).expect(204);
  await request(app)
    .delete("/api/v1/playback/" + stream.id)
    .set("Authorization", auth(viewer))
    .expect(204);
  await request(app).get(segment!).expect(403);
  const resumed = (await start().expect(200)).body.data;
  expect(resumed.positionMs).toBe(700);
  const complete = "/api/v1/playback/" + resumed.id + "/progress";
  await request(app)
    .put(complete)
    .set("Authorization", auth(viewer))
    .send({ positionMs: 0, revision: resumed.revision, completed: true })
    .expect(400);
  await request(app)
    .put(complete)
    .set("Authorization", auth(viewer))
    .send({ positionMs: resumed.durationMs, revision: resumed.revision, completed: true })
    .expect(200);
  expect(
    (await db.playbackSession.findUniqueOrThrow({ where: { id: resumed.id } })).completedAt,
  ).not.toBeNull();
  expect(
    (
      await db.watchProgress.findUniqueOrThrow({
        where: { userId_contentId: { userId: who.id, contentId } },
      })
    ).positionMs,
  ).toBe(0);

  await db.device.update({ where: { id: device.id }, data: { revokedAt: new Date() } });
  await request(app).get(resumed.url).expect(403);

  await request(app)
    .patch(pub)
    .set("Authorization", auth(editor))
    .send({ status: "DRAFT" })
    .expect(200);
  expect(
    (await request(app).get("/api/v1/catalog").query({ q: prefix }).expect(200)).body.data.total,
  ).toBe(0);
});
it("claims only once, recovers expired leases, and retries a bad MP4 without exposing diagnostics", async () => {
  const upload = v + "/contents/" + contentId + "/assets";
  const invalid = Buffer.from("0000ftyp0000broken");
  const result = await request(app)
    .post(upload)
    .set("Authorization", auth(operator))
    .type("video/mp4")
    .send(invalid)
    .expect(201);
  const jobId = result.body.data.jobs[0].id;
  const claims = await Promise.all([claimJob(db), claimJob(db)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  await db.processingJob.update({
    where: { id: jobId },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  expect(await claimJob(db)).toBeNull();
  expect((await db.processingJob.findUniqueOrThrow({ where: { id: jobId } })).lastErrorCode).toBe(
    "LEASE_EXPIRED",
  );
  await request(app)
    .post(v + "/jobs/" + jobId + "/retry")
    .set("Authorization", auth(operator))
    .send({})
    .expect(200);
  expect(await processNext(config, deps)).toBe(true);
  const failed = await db.processingJob.findUniqueOrThrow({ where: { id: jobId } });
  expect(failed.status).toBe("FAILED");
  expect(failed.attempts).toBe(2);
  expect(failed.lastErrorCode).toBe("PROCESSING_FAILED");
});
