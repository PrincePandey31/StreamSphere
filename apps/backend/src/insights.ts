import type { Express, RequestHandler, Response } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Dependencies } from "./infrastructure.js";
import { enforceRateLimit } from "./infrastructure.js";
import { ApiError, entitlement } from "./domain.js";
import { rank } from "./recommendations.js";
const select = {
  id: true,
  title: true,
  description: true,
  categoryId: true,
  category: { select: { name: true, slug: true } },
  accessTier: true,
  publishedAt: true,
  assets: {
    where: { status: "READY" as const, masterKey: { not: null } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
    select: { durationMs: true, renditions: { select: { height: true } } },
  },
} satisfies Prisma.ContentSelect;
const ok = (res: Response, data: unknown) => res.json({ data, requestId: res.req.requestId });
export function insights(app: Express, { db, redis }: Dependencies, auth: RequestHandler) {
  app.get("/api/v1/recommendations", auth, async (req, res) => {
    const id = req.actor!.id;
    await enforceRateLimit(redis, "streamsphere:recommendations:" + id, 60, 60);
    const now = new Date(),
      since = new Date(now.getTime() - 30 * 86400000);
    const sub = await db.subscription.findUnique({
      where: { userId: id },
      include: { plan: true },
    });
    const rights = entitlement(sub, now);
    if (!rights.active) return ok(res, { items: [], strategy: "content-based", active: false });
    const filter: Prisma.ContentWhereInput = {
      status: "PUBLISHED",
      AND: [
        { OR: [{ seriesId: null }, { series: { status: "PUBLISHED" } }] },
        ...(rights.premiumAccess
          ? []
          : [
              { accessTier: "FREE" as const },
              { OR: [{ seriesId: null }, { series: { accessTier: "FREE" as const } }] },
            ]),
      ],
    };
    const [titles, history, saved] = await Promise.all([
      db.content.findMany({
        where: filter,
        select,
        orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
        take: 1000,
      }),
      db.watchProgress.findMany({
        where: { userId: id, content: filter },
        select: { content: { select }, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      db.playlistItem.findMany({
        where: { playlist: { userId: id }, content: filter },
        select: { content: { select } },
        orderBy: { addedAt: "desc" },
        take: 100,
      }),
    ]);
    const signals = new Map<
      string,
      { id: string; title: string; description: string; categoryId: string; weight: number }
    >();
    for (const h of history) {
      const t = h.content,
        age = Math.max(0, (now.getTime() - h.updatedAt.getTime()) / 86400000);
      signals.set(t.id, { ...t, weight: 1 + 2 * Math.exp(-age / 30) });
    }
    for (const h of saved) {
      const t = h.content,
        prior = signals.get(t.id);
      if (!prior) signals.set(t.id, { ...t, weight: 2 });
    }
    const eligible = titles.filter(
      (t) => !t.assets.length || t.assets[0]!.renditions.some((r) => r.height <= rights.maxHeight),
    );
    const counts = await db.playbackSession.groupBy({
      by: ["contentId"],
      where: { createdAt: { gte: since }, contentId: { in: eligible.map((t) => t.id) } },
      _count: { _all: true },
    });
    return ok(res, {
      items: rank(
        eligible,
        [...signals.values()],
        new Map(counts.map((c) => [c.contentId, c._count._all])),
        now,
      ).map(({ content, reason }) => ({
        content: { ...content, assets: content.assets.map((a) => ({ durationMs: a.durationMs })) },
        reason,
      })),
      strategy: signals.size ? "content-based" : "cold-start",
      active: true,
    });
  });
  app.get("/api/v1/admin/analytics", auth, async (req, res) => {
    if (req.actor!.role !== "ADMIN") throw new ApiError(403, "FORBIDDEN", "Admin access required.");
    await enforceRateLimit(redis, "streamsphere:analytics:" + req.actor!.id, 30, 60);
    const days = z.coerce
      .number()
      .int()
      .refine((n) => n === 7 || n === 30)
      .default(7)
      .parse(req.query.days);
    const now = new Date(),
      since = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * 86400000,
      );
    const [totals, daily, top, paid, failed, active] = await db.$transaction(
      [
        db.$queryRaw<
          { starts: number; viewers: number; completed: number }[]
        >`SELECT count(*)::int AS starts,count(DISTINCT "userId")::int AS viewers,count("completedAt")::int AS completed FROM "PlaybackSession" WHERE "createdAt">=${since} AND "createdAt"<=${now}`,
        db.$queryRaw<
          { day: string; starts: number; completed: number }[]
        >`SELECT to_char("createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*)::int AS starts,count("completedAt")::int AS completed FROM "PlaybackSession" WHERE "createdAt">=${since} AND "createdAt"<=${now} GROUP BY 1 ORDER BY 1`,
        db.$queryRaw<
          { id: string; title: string; starts: number; completed: number }[]
        >`SELECT c.id,c.title,count(*)::int AS starts,count(s."completedAt")::int AS completed FROM "PlaybackSession" s JOIN "Content" c ON c.id=s."contentId" WHERE s."createdAt">=${since} AND s."createdAt"<=${now} GROUP BY c.id,c.title ORDER BY starts DESC,c.id LIMIT 10`,
        db.sandboxPayment.aggregate({
          where: { status: "SUCCEEDED", settledAt: { gte: since, lte: now } },
          _sum: { amountPaise: true },
          _count: { _all: true },
        }),
        db.sandboxPayment.count({
          where: { status: "FAILED", settledAt: { gte: since, lte: now } },
        }),
        db.playbackSession.count({
          where: {
            status: "ACTIVE",
            expiresAt: { gt: now },
            auth: { revokedAt: null, expiresAt: { gt: now } },
            device: { revokedAt: null },
            user: { status: "ACTIVE" },
          },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    const map = new Map(daily.map((d) => [d.day, d]));
    const series = Array.from({ length: days }, (_, i) => {
      const day = new Date(since.getTime() + i * 86400000).toISOString().slice(0, 10);
      return map.get(day) ?? { day, starts: 0, completed: 0 };
    });
    return ok(res, {
      days,
      timezone: "UTC",
      ...totals[0],
      daily: series,
      top,
      openSessions: active,
      sandbox: {
        successfulPayments: paid._count._all,
        failedPayments: failed,
        amountPaise: paid._sum.amountPaise ?? 0,
        currency: "INR",
      },
    });
  });
}
