import express, { type Express, type RequestHandler, type Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { Config } from "./config.js";
import { enforceRateLimit, type Dependencies } from "./infrastructure.js";
import { ApiError, uuid } from "./domain.js";

export const MAX_UPLOAD = 32 * 1024 * 1024;
export const canEdit = (r: string) => ["ADMIN", "CONTENT_EDITOR"].includes(r);
export const canUpload = (r: string) => ["ADMIN", "MEDIA_OPS"].includes(r);
const slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(80);
const fields = z.object({
  slug,
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  accessTier: z.enum(["FREE", "PREMIUM"]),
  categoryId: uuid,
});
export const createContentSchema = fields
  .extend({
    type: z.enum(["MOVIE", "SERIES", "EPISODE"]),
    seriesId: uuid.optional(),
    seasonNumber: z.number().int().min(1).max(1000).optional(),
    episodeNumber: z.number().int().min(1).max(10000).optional(),
  })
  .strict()
  .refine((d) =>
    d.type === "EPISODE"
      ? !!(d.seriesId && d.seasonNumber && d.episodeNumber)
      : !d.seriesId && !d.seasonNumber && !d.episodeNumber,
  );
const summary = {
  id: true,
  status: true,
  durationMs: true,
  createdAt: true,
  jobs: { select: { id: true, status: true, attempts: true, lastErrorCode: true } },
  renditions: { select: { height: true, bitrateKbps: true }, orderBy: { height: "asc" as const } },
  thumbnails: { select: { offsetMs: true } },
} satisfies Prisma.MediaAssetSelect;
export function isMp4(body: Buffer) {
  return Buffer.isBuffer(body) && body.length >= 12 && body.toString("ascii", 4, 8) === "ftyp";
}
export function installMediaRoutes(
  app: Express,
  config: Config,
  deps: Dependencies,
  auth: RequestHandler,
  role: (fn: (r: string) => boolean) => RequestHandler,
  ok: (res: Response, data: unknown, status?: number) => Response,
) {
  const db = deps.db,
    v = "/api/v1/studio";
  const staff = role((r) => canEdit(r) || canUpload(r));
  const editor = role(canEdit),
    operator = role(canUpload);
  const audit = (
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    requestId: string,
  ) => tx.auditLog.create({ data: { actorId, action, targetId, requestId } });
  app.get(v + "/categories", auth, staff, async (_req, res) =>
    ok(res, await db.category.findMany({ orderBy: { name: "asc" } })),
  );
  app.post(v + "/categories", auth, editor, async (req, res) => {
    const data = z
      .object({ slug, name: z.string().trim().min(1).max(80) })
      .strict()
      .parse(req.body);
    const result = await db.$transaction(async (tx) => {
      const c = await tx.category.create({ data });
      await audit(tx, req.actor!.id, "CATEGORY_CREATED", c.id, req.requestId);
      return c;
    });
    return ok(res, result, 201);
  });
  app.get(v + "/contents", auth, staff, async (req, res) => {
    const { page, q } = z
      .object({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        q: z.string().trim().max(80).optional(),
      })
      .strict()
      .parse(req.query);
    const where: Prisma.ContentWhereInput = q
      ? { title: { contains: q, mode: "insensitive" } }
      : {};
    const [items, total] = await db.$transaction([
      db.content.findMany({
        where,
        include: { category: true, assets: { select: summary, orderBy: { createdAt: "desc" } } },
        take: 20,
        skip: (page - 1) * 20,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      }),
      db.content.count({ where }),
    ]);
    return ok(res, { items, total, page, pageSize: 20 });
  });
  app.post(v + "/contents", auth, editor, async (req, res) => {
    const data = createContentSchema.parse(req.body);
    const item = await db.$transaction(async (tx) => {
      if (!(await tx.category.findUnique({ where: { id: data.categoryId } })))
        throw new ApiError(400, "CATEGORY_REQUIRED", "Choose an existing category.");
      if (data.seriesId) {
        const parent = await tx.content.findUnique({ where: { id: data.seriesId } });
        if (parent?.type !== "SERIES")
          throw new ApiError(400, "SERIES_REQUIRED", "Choose an existing series.");
      }
      const item = await tx.content.create({ data });
      await audit(tx, req.actor!.id, "CONTENT_CREATED", item.id, req.requestId);
      return item;
    });
    return ok(res, item, 201);
  });
  app.patch(v + "/contents/:id", auth, editor, async (req, res) => {
    const id = uuid.parse(req.params.id),
      data = fields
        .partial()
        .strict()
        .refine((d) => Object.keys(d).length > 0)
        .parse(req.body);
    const item = await db.$transaction(async (tx) => {
      if (data.categoryId && !(await tx.category.findUnique({ where: { id: data.categoryId } })))
        throw new ApiError(400, "CATEGORY_REQUIRED", "Choose an existing category.");
      const c = await tx.content.update({ where: { id }, data });
      await audit(tx, req.actor!.id, "CONTENT_UPDATED", id, req.requestId);
      return c;
    });
    return ok(res, item);
  });
  app.patch(v + "/contents/:id/publication", auth, editor, async (req, res) => {
    const id = uuid.parse(req.params.id),
      { status } = z
        .object({ status: z.enum(["DRAFT", "PUBLISHED"]) })
        .strict()
        .parse(req.body);
    const item = await db.$transaction(async (tx) => {
      // Serialize publication changes. Series and episode mutations share their parent's lock.
      const initial = await tx.content.findUnique({ where: { id } });
      if (!initial) throw new ApiError(404, "NOT_FOUND", "Title not found.");
      const lockId = initial.seriesId ?? id;
      await tx.$queryRaw`SELECT id FROM "Content" WHERE id=${lockId}::uuid FOR UPDATE`;
      const current = await tx.content.findUniqueOrThrow({ where: { id } });
      if (status === "PUBLISHED" && current.status !== "PUBLISHED") {
        if (
          current.type !== "SERIES" &&
          !(await tx.mediaAsset.findFirst({ where: { contentId: id, status: "READY" } }))
        )
          throw new ApiError(409, "MEDIA_NOT_READY", "Process a video before publishing.");
        if (
          current.type === "EPISODE" &&
          (await tx.content.findUnique({ where: { id: current.seriesId! } }))?.status !==
            "PUBLISHED"
        )
          throw new ApiError(409, "SERIES_NOT_PUBLISHED", "Publish the parent series first.");
      }
      if (status === "DRAFT" && current.type === "SERIES") {
        await tx.content.updateMany({
          where: { seriesId: id, status: "PUBLISHED" },
          data: { status: "DRAFT", publishedAt: null },
        });
      }
      const c = await tx.content.update({
        where: { id },
        data: {
          status,
          publishedAt: status === "PUBLISHED" ? (current.publishedAt ?? new Date()) : null,
        },
      });
      await audit(tx, req.actor!.id, "CONTENT_" + status, id, req.requestId);
      return c;
    });
    return ok(res, item);
  });
  let activeUploads = 0;
  const limit: RequestHandler = async (req, res, next) => {
    if (!req.is("video/mp4"))
      throw new ApiError(415, "MP4_REQUIRED", "Use video/mp4 with a raw MP4 body.");
    await enforceRateLimit(deps.redis, "streamsphere:upload:" + req.actor!.id, 12, 60);
    if (activeUploads >= 2)
      throw new ApiError(429, "UPLOAD_BUSY", "Try again when an upload finishes.");
    activeUploads++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        activeUploads--;
      }
    };
    res.once("finish", release);
    res.once("close", release);
    next();
  };
  app.post(
    v + "/contents/:id/assets",
    auth,
    operator,
    limit,
    express.raw({ type: "video/mp4", limit: MAX_UPLOAD }),
    async (req, res) => {
      const contentId = uuid.parse(req.params.id),
        body = req.body;
      if (!isMp4(body)) throw new ApiError(400, "INVALID_MP4", "Select a valid MP4 file.");
      const content = await db.content.findUnique({ where: { id: contentId } });
      if (!content) throw new ApiError(404, "NOT_FOUND", "Title not found.");
      if (content.type === "SERIES")
        throw new ApiError(409, "SERIES_ASSET", "Upload to an episode instead.");
      const checksum = createHash("sha256").update(body).digest("hex"),
        idempotencyKey = contentId + ":" + checksum;
      const prior = await db.processingJob.findUnique({
        where: { idempotencyKey },
        include: { asset: { select: summary } },
      });
      if (prior) return ok(res, prior.asset, 200);
      const id = randomUUID(),
        key = "source/" + id + ".mp4";
      try {
        await deps.storage.put(config.STORAGE_BUCKET, key, body, "video/mp4");
      } catch {
        throw new ApiError(503, "STORAGE_UNAVAILABLE", "Media storage is temporarily unavailable.");
      }
      try {
        const asset = await db.$transaction(async (tx) => {
          const a = await tx.mediaAsset.create({
            data: {
              id,
              contentId,
              storageKey: key,
              checksum,
              mimeType: "video/mp4",
              bytes: BigInt(body.length),
              jobs: { create: { kind: "TRANSCODE", idempotencyKey } },
            },
            select: summary,
          });
          await audit(tx, req.actor!.id, "MEDIA_UPLOADED", id, req.requestId);
          return a;
        });
        return ok(res, asset, 201);
      } catch (error) {
        // Only compensate when database confirms the object is not referenced.
        const committed = await db.processingJob.findUnique({
          where: { idempotencyKey },
          include: { asset: { select: summary } },
        });
        if (committed) {
          if (committed.asset.id !== id)
            await deps.storage.remove(config.STORAGE_BUCKET, key).catch(() => {});
          return ok(res, committed.asset);
        }
        await deps.storage.remove(config.STORAGE_BUCKET, key).catch(() => {});
        throw error;
      }
    },
  );
  app.post(v + "/jobs/:id/retry", auth, operator, async (req, res) => {
    const id = uuid.parse(req.params.id);
    const result = await db.$transaction(async (tx) => {
      const changed = await tx.processingJob.updateMany({
        where: { id, status: "FAILED", attempts: { lt: 3 } },
        data: { status: "QUEUED", lastErrorCode: null, leaseId: null, leaseUntil: null },
      });
      if (!changed.count)
        throw new ApiError(
          409,
          "NOT_RETRYABLE",
          "Retry is available for failed jobs with fewer than three attempts.",
        );
      const job = await tx.processingJob.findUniqueOrThrow({ where: { id } });
      await tx.mediaAsset.update({ where: { id: job.assetId }, data: { status: "UPLOADED" } });
      await audit(tx, req.actor!.id, "MEDIA_RETRY_QUEUED", id, req.requestId);
      return { id: job.id, status: job.status };
    });
    return ok(res, result);
  });
}
