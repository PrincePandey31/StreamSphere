import type { Express, RequestHandler, Response } from "express";
import type { Prisma } from "@prisma/client";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ApiError, entitlement, uuid } from "./domain.js";
import { lockUser } from "./auth.js";
import type { Dependencies } from "./infrastructure.js";
import type { Config } from "./config.js";

const deny = () => new ApiError(403, "PLAYBACK_DENIED", "Check your plan, device and session.");
const missing = () => new ApiError(404, "NOT_FOUND", "Title or playlist unavailable.");
const brief = {
  id: true,
  title: true,
  accessTier: true,
  assets: {
    where: { status: "READY" as const, masterKey: { not: null } },
    orderBy: { createdAt: "desc" as const },
    select: { durationMs: true },
    take: 1,
  },
};
const ok = (res: Response, data: unknown) => res.json({ data, requestId: res.req.requestId });
export function playback(
  app: Express,
  c: Config,
  { db, storage }: Dependencies,
  auth: RequestHandler,
) {
  const v = "/api/v1",
    p = v + "/playback";
  function sign(id: string, file: string, exp: number) {
    return createHmac("sha256", c.JWT_SECRET)
      .update(["media-v1", id, file, exp].join("|"))
      .digest("hex");
  }
  const link = (id: string, file: string, exp: number) =>
    p + "/" + id + "/media/" + file + "?exp=" + exp + "&sig=" + sign(id, file, exp);
  app.post(p, auth, async (req, res) => {
    const { deviceId, contentId } = z
      .object({ deviceId: uuid, contentId: uuid })
      .strict()
      .parse(req.body);
    const userId = req.actor!.id,
      authId = req.sessionId!;
    const result = await db.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const now = new Date();
      const account = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: { subscription: { include: { plan: true } } },
      });
      const rights = entitlement(account.subscription, now);
      if (
        !rights.active ||
        account.status !== "ACTIVE" ||
        !(await tx.device.findFirst({ where: { id: deviceId, userId, revokedAt: null } })) ||
        !(await tx.authSession.findFirst({
          where: { id: authId, userId, revokedAt: null, expiresAt: { gt: now } },
        }))
      )
        throw deny();
      const title = await tx.content.findFirst({
        where: { id: contentId, status: "PUBLISHED" },
        include: {
          series: true,
          assets: {
            where: { status: "READY", masterKey: { not: null } },
            orderBy: { createdAt: "desc" },
            take: 1,
            include: { renditions: true },
          },
        },
      });
      const asset = title?.assets[0];
      if (!title || !asset) throw missing();
      if (
        (title.series && title.series.status !== "PUBLISHED") ||
        (!rights.premiumAccess &&
          (title.accessTier === "PREMIUM" || title.series?.accessTier === "PREMIUM")) ||
        !asset.renditions.some((r) => r.height <= rights.maxHeight)
      )
        throw deny();
      const live = {
        userId,
        status: "ACTIVE" as const,
        expiresAt: { gt: now },
        auth: { revokedAt: null, expiresAt: { gt: now } },
      };
      if ((await tx.playbackSession.count({ where: live })) >= rights.maxStreams)
        throw new ApiError(
          409,
          "STREAM_LIMIT",
          "Close another player or wait for its session to expire.",
        );
      const expiresAt = new Date(Date.now() + 300000);
      const stream = await tx.playbackSession.create({
        data: { userId, deviceId, contentId, authId, assetId: asset.id, expiresAt },
      });
      const progress = await tx.watchProgress.findUnique({
        where: { userId_contentId: { userId, contentId } },
      });
      return {
        id: stream.id,
        url: link(stream.id, "master.m3u8", expiresAt.getTime()),
        expiresAt,
        positionMs: progress?.positionMs ?? 0,
        revision: progress?.revision ?? 0,
        durationMs: asset.durationMs,
      };
    });
    return ok(res, result);
  });
  async function live(id: string, tx: Prisma.TransactionClient = db) {
    const s = await tx.playbackSession.findUnique({
      where: { id },
      include: {
        auth: true,
        device: true,
        user: { include: { subscription: { include: { plan: true } } } },
        content: { include: { series: true } },
        asset: { include: { renditions: true } },
      },
    });
    const now = new Date();
    if (
      !s ||
      s.status !== "ACTIVE" ||
      s.expiresAt <= now ||
      !s.auth ||
      s.auth.userId !== s.userId ||
      s.auth.revokedAt ||
      s.auth.expiresAt <= now ||
      s.user.status !== "ACTIVE" ||
      s.device.revokedAt ||
      s.content.status !== "PUBLISHED" ||
      (s.content.series && s.content.series.status !== "PUBLISHED") ||
      !s.asset?.masterKey ||
      s.asset.status !== "READY" ||
      s.asset.contentId !== s.contentId
    )
      throw deny();
    const rights = entitlement(s.user.subscription, now);
    if (
      !rights.active ||
      (!rights.premiumAccess &&
        (s.content.accessTier === "PREMIUM" || s.content.series?.accessTier === "PREMIUM"))
    )
      throw deny();
    return {
      s,
      asset: s.asset,
      levels: s.asset.renditions.filter((r) => r.height <= rights.maxHeight),
    };
  }
  app.get(p + "/:id/media/:file", async (req, res) => {
    const id = uuid.parse(req.params.id),
      file = z.string().parse(req.params.file);
    const exp = Number(req.query.exp),
      sig = String(req.query.sig);
    if (
      !Number.isSafeInteger(exp) ||
      exp <= Date.now() ||
      !/^[a-f0-9]{64}$/.test(sig) ||
      !timingSafeEqual(Buffer.from(sig), Buffer.from(sign(id, file, exp)))
    )
      throw deny();
    const { s, levels } = await live(id);
    if (exp !== s.expiresAt.getTime() || !levels.length) throw deny();
    const url = (name: string) => link(id, name, exp);
    if (file === "master.m3u8")
      return res
        .type("application/vnd.apple.mpegurl")
        .send(
          "#EXTM3U\n#EXT-X-VERSION:3\n" +
            levels
              .map(
                (r) =>
                  "#EXT-X-STREAM-INF:BANDWIDTH=" +
                  (r.bitrateKbps + 160) * 1000 +
                  "\n" +
                  url("v" + r.height + ".m3u8") +
                  "\n",
              )
              .join(""),
        );
    const match = /^v(\d+)(?:\.m3u8|-\d{5}\.ts)$/.exec(file);
    const level = levels.find((r) => r.height === Number(match?.[1]));
    if (!level) throw deny();
    const key = level.storageKey.slice(0, level.storageKey.lastIndexOf("/") + 1) + file;
    const bytes = await storage.get(c.STORAGE_BUCKET, key);
    if (file.endsWith(".ts")) return res.type("video/mp2t").send(bytes);
    const lines = bytes
      .toString()
      .split(/\r?\n/)
      .map((line) => {
        if (!line || line.startsWith("#")) {
          if (line.includes("URI=")) throw deny();
          return line;
        }
        if (!new RegExp("^v" + level.height + "-[0-9]{5}[.]ts$").test(line)) throw deny();
        return url(line);
      });
    return res.type("application/vnd.apple.mpegurl").send(lines.join("\n"));
  });
  app.delete(p + "/:id", auth, async (req, res) => {
    await db.playbackSession.updateMany({
      where: { id: uuid.parse(req.params.id), userId: req.actor!.id, authId: req.sessionId },
      data: { status: "ENDED" },
    });
    res.status(204).end();
  });
  app.put(p + "/:id/progress", auth, async (req, res) => {
    const id = uuid.parse(req.params.id);
    const nextRevision = await db.$transaction(async (tx) => {
      await lockUser(tx, req.actor!.id);
      const { s, asset, levels } = await live(id, tx);
      if (s.userId !== req.actor!.id || s.authId !== req.sessionId || !levels.length) throw deny();
      const { positionMs, revision, completed } = z
        .object({
          positionMs: z
            .number()
            .int()
            .min(0)
            .max(asset.durationMs ?? 0),
          revision: z.number().int().min(0).max(2147483646),
          completed: z.boolean().default(false),
        })
        .strict()
        .parse(req.body);
      if (
        completed &&
        (!asset.durationMs ||
          positionMs < asset.durationMs - Math.min(1000, Math.floor(asset.durationMs * 0.1)))
      )
        throw new ApiError(400, "INVALID_COMPLETION", "Completion position must be near the end.");
      const where = { userId: s.userId, contentId: s.contentId },
        saved = completed ? 0 : positionMs;
      const result =
        revision === 0
          ? await tx.watchProgress.createMany({
              data: [{ ...where, positionMs: saved, revision: 1 }],
              skipDuplicates: true,
            })
          : await tx.watchProgress.updateMany({
              where: { ...where, revision },
              data: { positionMs: saved, revision: { increment: 1 } },
            });
      if (!result.count)
        throw new ApiError(
          409,
          "STALE_PROGRESS",
          "Progress changed on another player. Reopen this title.",
        );
      if (completed)
        await tx.playbackSession.updateMany({
          where: { id: s.id, completedAt: null },
          data: { completedAt: new Date() },
        });
      return revision + 1;
    });
    return ok(res, { revision: nextRevision });
  });
  app.get(v + "/history", auth, async (req, res) =>
    ok(
      res,
      await db.watchProgress.findMany({
        where: { userId: req.actor!.id, content: { status: "PUBLISHED" } },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: { content: { select: brief }, positionMs: true, updatedAt: true },
      }),
    ),
  );
  app.delete(v + "/history/:id", auth, async (req, res) => {
    await db.watchProgress.deleteMany({
      where: { userId: req.actor!.id, contentId: uuid.parse(req.params.id) },
    });
    res.status(204).end();
  });
  const lists = v + "/playlists";
  app.get(lists, auth, async (req, res) =>
    ok(
      res,
      await db.playlist.findMany({
        where: { userId: req.actor!.id },
        orderBy: { createdAt: "desc" },
        include: {
          items: {
            where: { content: { status: "PUBLISHED" } },
            orderBy: { addedAt: "desc" },
            select: { content: { select: brief } },
          },
        },
      }),
    ),
  );
  app.post(lists, auth, async (req, res) =>
    ok(
      res,
      await db.playlist.create({
        data: {
          userId: req.actor!.id,
          name: z.string().trim().min(1).max(80).parse(req.body?.name),
        },
      }),
    ),
  );
  app.delete(lists + "/:id", auth, async (req, res) => {
    await db.playlist.deleteMany({
      where: { id: uuid.parse(req.params.id), userId: req.actor!.id },
    });
    res.status(204).end();
  });
  const path = lists + "/:id/items/:contentId";
  app.put(path, auth, async (req, res) => {
    const playlistId = uuid.parse(req.params.id),
      contentId = uuid.parse(req.params.contentId);
    if (
      !(await db.playlist.findFirst({ where: { id: playlistId, userId: req.actor!.id } })) ||
      !(await db.content.findFirst({ where: { id: contentId, status: "PUBLISHED" } }))
    )
      throw missing();
    await db.playlistItem.createMany({ data: [{ playlistId, contentId }], skipDuplicates: true });
    res.status(204).end();
  });
  app.delete(path, auth, async (req, res) => {
    await db.playlistItem.deleteMany({
      where: {
        playlistId: uuid.parse(req.params.id),
        playlist: { userId: req.actor!.id },
        contentId: uuid.parse(req.params.contentId),
      },
    });
    res.status(204).end();
  });
}
