import { billing } from "./billing.js";
import { insights } from "./insights.js";
import { playback } from "./playback.js";
import express, { type Request, type Response, type NextFunction } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { randomUUID, createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z, ZodError } from "zod";
import type { Config } from "./config.js";
import type { Dependencies } from "./infrastructure.js";
import { enforceRateLimit, checkReady } from "./infrastructure.js";
import {
  ApiError,
  canManageSubscriptions,
  emailSchema,
  entitlement,
  passwordSchema,
  publicUser,
  readAccess,
  uuid,
} from "./domain.js";
import { register, login, rotate, logout, lockUser } from "./auth.js";
import { installMediaRoutes } from "./media-routes.js";

type CurrentUser = Prisma.UserGetPayload<{ select: typeof publicUser }>;
declare module "express-serve-static-core" {
  interface Request {
    requestId: string;
    actor?: CurrentUser;
    sessionId?: string;
  }
}
const REFRESH_COOKIE = "streamsphere_refresh";
const cookieBase = { httpOnly: true, sameSite: "strict" as const, path: "/api/v1/auth" };
const tokenShape = z.string().regex(/^[A-Za-z0-9_-]{64}$/);
const deviceSchema = z
  .object({ externalId: uuid, label: z.string().trim().min(1).max(60) })
  .strict();
const pageSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
    q: z.string().trim().max(80).optional(),
    category: z.string().trim().max(80).optional(),
  })
  .strict();

export function createApp(config: Config, deps: Dependencies, { log = true } = {}) {
  const { db, redis } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader("X-Request-ID", req.requestId);
    res.setHeader("Cache-Control", "no-store");
    const start = performance.now();
    res.on("finish", () => {
      if (log)
        console.log(
          JSON.stringify({
            level: "info",
            event: "http",
            requestId: req.requestId,
            method: req.method,
            route: req.route?.path ?? "unmatched",
            status: res.statusCode,
            durationMs: Math.round(performance.now() - start),
          }),
        );
    });
    next();
  });
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || origin === config.WEB_ORIGIN),
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization"],
      exposedHeaders: ["X-Request-ID"],
    }),
  );
  app.use(express.json({ limit: "32kb", strict: true }));
  app.use(cookieParser());
  const ok = (res: Response, data: unknown, status = 200) =>
    res.status(status).json({ data, requestId: res.req.requestId });
  const auth = async (req: Request, _res: Response, next: NextFunction) => {
    const bearer = req.get("Authorization");
    if (!bearer?.startsWith("Bearer "))
      throw new ApiError(401, "AUTH_REQUIRED", "Sign in to continue.");
    const claims = readAccess(config, bearer.slice(7));
    const session = await db.authSession.findUnique({
      where: { id: claims.sid },
      include: { user: { select: publicUser } },
    });
    if (
      !session ||
      session.userId !== claims.sub ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== "ACTIVE"
    )
      throw new ApiError(401, "SESSION_REVOKED", "Sign in again.");
    req.actor = session.user;
    req.sessionId = session.id;
    next();
  };
  const role =
    (predicate: (value: string) => boolean) =>
    (req: Request, _res: Response, next: NextFunction) => {
      if (!req.actor || !predicate(req.actor.role))
        throw new ApiError(403, "FORBIDDEN", "You do not have permission.");
      next();
    };
  const cookieOrigin = (req: Request, _res: Response, next: NextFunction) => {
    const origin = req.get("Origin");
    if (origin && origin !== config.WEB_ORIGIN)
      throw new ApiError(403, "ORIGIN_DENIED", "Request origin is not permitted.");
    if (!req.is("application/json"))
      throw new ApiError(415, "JSON_REQUIRED", "Use application/json.");
    next();
  };
  const rate = async (req: Request, _res: Response, next: NextFunction) => {
    const key = createHash("sha256")
      .update(req.ip ?? "unknown")
      .digest("hex");
    await enforceRateLimit(redis, "streamsphere:auth:" + key, 30, 60);
    next();
  };
  const authResponse = (res: Response, value: Awaited<ReturnType<typeof login>>, status = 200) => {
    res.cookie(REFRESH_COOKIE, value.refreshToken, {
      ...cookieBase,
      secure: config.COOKIE_SECURE,
      maxAge: Math.max(0, value.expiresAt.getTime() - Date.now()),
    });
    return ok(
      res,
      { user: value.user, accessToken: value.accessToken, expiresIn: config.ACCESS_TOKEN_SECONDS },
      status,
    );
  };
  app.get("/health", (_req, res) => res.json({ status: "ok", service: "streamsphere-api" }));
  app.get("/ready", async (_req, res) => {
    const checks = await checkReady(deps, config);
    const ready = Object.values(checks).every(Boolean);
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", checks });
  });
  const v = "/api/v1";
  app.post(v + "/auth/register", cookieOrigin, rate, async (req, res) => {
    const data = z
      .object({
        email: emailSchema,
        displayName: z.string().trim().min(2).max(80),
        password: passwordSchema,
      })
      .strict()
      .parse(req.body);
    return authResponse(res, await register(db, config, data), 201);
  });
  app.post(v + "/auth/login", cookieOrigin, rate, async (req, res) => {
    const { email, password } = z
      .object({ email: emailSchema, password: z.string().min(1).max(128) })
      .strict()
      .parse(req.body);
    return authResponse(res, await login(db, config, email, password));
  });
  app.post(v + "/auth/refresh", cookieOrigin, rate, async (req, res) => {
    const parsed = tokenShape.safeParse(req.cookies[REFRESH_COOKIE]);
    if (!parsed.success) throw new ApiError(401, "INVALID_REFRESH_TOKEN", "Sign in again.");
    try {
      return authResponse(res, await rotate(db, config, parsed.data, req.requestId));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401)
        res.clearCookie(REFRESH_COOKIE, { ...cookieBase, secure: config.COOKIE_SECURE });
      throw error;
    }
  });
  app.post(v + "/auth/logout", cookieOrigin, async (req, res) => {
    const parsed = tokenShape.safeParse(req.cookies[REFRESH_COOKIE]);
    await logout(db, parsed.success ? parsed.data : undefined);
    res.clearCookie(REFRESH_COOKIE, { ...cookieBase, secure: config.COOKIE_SECURE });
    return res.status(204).end();
  });
  app.get(v + "/me", auth, (req, res) => ok(res, req.actor));
  app.get(v + "/plans", async (_req, res) =>
    ok(res, await db.plan.findMany({ orderBy: { pricePaise: "asc" } })),
  );
  app.get(v + "/subscriptions/me", auth, async (req, res) => {
    const sub = await db.subscription.findUnique({
      where: { userId: req.actor!.id },
      include: { plan: true },
    });
    return ok(res, { subscription: sub, entitlement: entitlement(sub) });
  });
  app.get(v + "/devices", auth, async (req, res) =>
    ok(
      res,
      await db.device.findMany({
        where: { userId: req.actor!.id, revokedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    ),
  );
  app.post(v + "/devices", auth, async (req, res) => {
    const data = deviceSchema.parse(req.body),
      userId = req.actor!.id;
    const { device, created } = await db.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { subscription: { include: { plan: true } } },
      });
      const session = await tx.authSession.findUnique({ where: { id: req.sessionId! } });
      if (
        user?.status !== "ACTIVE" ||
        !session ||
        session.revokedAt ||
        session.expiresAt <= new Date()
      )
        throw new ApiError(401, "SESSION_REVOKED", "Sign in again.");
      const access = entitlement(user.subscription);
      if (!access.active)
        throw new ApiError(403, "SUBSCRIPTION_INACTIVE", "An active subscription is required.");
      const existing = await tx.device.findUnique({
        where: { userId_externalId: { userId, externalId: data.externalId } },
      });
      if (existing && !existing.revokedAt) return { device: existing, created: false };
      const count = await tx.device.count({ where: { userId, revokedAt: null } });
      if (count >= access.maxDevices)
        throw new ApiError(409, "DEVICE_LIMIT", "Remove a device to register another.");
      const device = await tx.device.upsert({
        where: { userId_externalId: { userId, externalId: data.externalId } },
        create: { userId, ...data },
        update: { label: data.label, revokedAt: null },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: "DEVICE_REGISTERED",
          targetId: device.id,
          requestId: req.requestId,
        },
      });
      return { device, created: true };
    });
    return ok(res, device, created ? 201 : 200);
  });
  app.delete(v + "/devices/:id", auth, async (req, res) => {
    const id = uuid.parse(req.params.id),
      userId = req.actor!.id;
    await db.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const result = await tx.device.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!result.count) throw new ApiError(404, "NOT_FOUND", "Device not found.");
      await tx.playbackSession.updateMany({
        where: { deviceId: id, userId, status: "ACTIVE" },
        data: { status: "ENDED" },
      });
      await tx.auditLog.create({
        data: { actorId: userId, action: "DEVICE_REVOKED", targetId: id, requestId: req.requestId },
      });
    });
    return res.status(204).end();
  });
  app.get(v + "/catalog", async (req, res) => {
    const { page, pageSize, q, category } = pageSchema.parse(req.query);
    const where: Prisma.ContentWhereInput = {
      status: "PUBLISHED",
      ...(category ? { category: { slug: category } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [items, total] = await db.$transaction(
      [
        db.content.findMany({
          where,
          select: {
            id: true,
            slug: true,
            title: true,
            description: true,
            type: true,
            accessTier: true,
            category: { select: { slug: true, name: true } },
            publishedAt: true,
            assets: {
              where: { status: "READY", masterKey: { not: null } },
              select: { durationMs: true },
              take: 1,
              orderBy: { createdAt: "desc" },
            },
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
        }),
        db.content.count({ where }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    return ok(res, { items, page, pageSize, total });
  });
  app.get(v + "/categories", async (_req, res) =>
    ok(
      res,
      await db.category.findMany({ select: { slug: true, name: true }, orderBy: { name: "asc" } }),
    ),
  );
  app.get(v + "/staff/users", auth, role(canManageSubscriptions), async (req, res) => {
    const { page, pageSize, q } = pageSchema
      .pick({ page: true, pageSize: true, q: true })
      .parse(req.query);
    const where = q
      ? {
          OR: [
            { email: { contains: q, mode: "insensitive" as const } },
            { displayName: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {};
    const [items, total] = await db.$transaction(
      [
        db.user.findMany({
          where,
          select: publicUser,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        }),
        db.user.count({ where }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    return ok(res, { items, page, pageSize, total });
  });
  app.patch(
    v + "/staff/users/:id/subscription",
    auth,
    role(canManageSubscriptions),
    async (req, res) => {
      const userId = uuid.parse(req.params.id);
      const data = z
        .object({
          planCode: z.enum(["FREE", "BASIC", "PREMIUM", "ULTIMATE"]),
          status: z.enum(["ACTIVE", "CANCELED"]),
          expiresAt: z.string().datetime({ offset: true }).nullable(),
        })
        .strict()
        .superRefine((v, ctx) => {
          if ((v.planCode === "FREE") !== (v.expiresAt === null))
            ctx.addIssue({
              code: "custom",
              path: ["expiresAt"],
              message: "Paid plans require an expiry; Free requires null.",
            });
        })
        .parse(req.body);
      const expiresAt = data.expiresAt ? new Date(data.expiresAt) : null,
        now = new Date();
      const startsAt = expiresAt && expiresAt <= now ? new Date(expiresAt.getTime() - 1000) : now;
      const result = await db.$transaction(async (tx) => {
        await lockUser(tx, userId);
        const target = await tx.user.findUnique({ where: { id: userId } });
        if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");
        const prior = await tx.subscription.findUnique({ where: { userId } });
        // Plan downgrades never leave more active devices than allowed.
        const plan = await tx.plan.findUniqueOrThrow({ where: { code: data.planCode } });
        const active = entitlement({ plan, status: data.status, startsAt, expiresAt }, now);
        const devices = await tx.device.findMany({
          where: { userId, revokedAt: null },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        const excess = devices.slice(active.maxDevices).map((d) => d.id);
        if (excess.length)
          await tx.device.updateMany({ where: { id: { in: excess } }, data: { revokedAt: now } });
        await tx.playbackSession.updateMany({
          where: { userId, status: "ACTIVE" },
          data: { status: "ENDED" },
        });
        const sub = await tx.subscription.upsert({
          where: { userId },
          create: { userId, planCode: data.planCode, status: data.status, expiresAt, startsAt },
          update: { planCode: data.planCode, status: data.status, expiresAt, startsAt },
          include: { plan: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.actor!.id,
            action: "SANDBOX_SUBSCRIPTION_CHANGED",
            targetId: userId,
            requestId: req.requestId,
            details: {
              from: prior?.planCode ?? null,
              to: data.planCode,
              status: data.status,
              deviceRevocations: excess.length,
            },
          },
        });
        return sub;
      });
      return ok(res, { subscription: result, entitlement: entitlement(result) });
    },
  );
  app.patch(
    v + "/admin/users/:id/status",
    auth,
    role((r) => r === "ADMIN"),
    async (req, res) => {
      const userId = uuid.parse(req.params.id),
        { status } = z
          .object({ status: z.enum(["ACTIVE", "SUSPENDED"]) })
          .strict()
          .parse(req.body);
      if (userId === req.actor!.id)
        throw new ApiError(
          409,
          "SELF_STATUS_CHANGE",
          "Administrators cannot change their own status.",
        );
      const result = await db.$transaction(async (tx) => {
        await lockUser(tx, userId);
        const user = await tx.user.update({
          where: { id: userId },
          data: { status },
          select: publicUser,
        });
        if (status === "SUSPENDED") {
          await tx.authSession.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          await tx.playbackSession.updateMany({
            where: { userId, status: "ACTIVE" },
            data: { status: "ENDED" },
          });
        }
        await tx.auditLog.create({
          data: {
            actorId: req.actor!.id,
            action: "ACCOUNT_STATUS_CHANGED",
            targetId: userId,
            requestId: req.requestId,
            details: { status },
          },
        });
        return user;
      });
      return ok(res, result);
    },
  );
  billing(app, config, deps, auth);
  insights(app, deps, auth);
  playback(app, config, deps, auth);
  installMediaRoutes(app, config, deps, auth, role, ok);
  app.use((_req, _res, next) => next(new ApiError(404, "NOT_FOUND", "Route not found.")));
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    let status = 500,
      code = "INTERNAL_ERROR",
      message = "Something went wrong.";
    if (error instanceof ApiError) ({ status, code, message } = error);
    else if (error instanceof ZodError) {
      status = 400;
      code = "INVALID_INPUT";
      message = "Check the supplied fields.";
    } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        status = 409;
        code = "CONFLICT";
        message = "A record already exists.";
      } else if (error.code === "P2025") {
        status = 404;
        code = "NOT_FOUND";
        message = "Record not found.";
      } else if (["P1001", "P1002", "P2024", "P2037"].includes(error.code)) {
        status = 503;
        code = "DATABASE_UNAVAILABLE";
        message = "Service temporarily unavailable.";
      }
    } else if (error instanceof Prisma.PrismaClientInitializationError) {
      status = 503;
      code = "DATABASE_UNAVAILABLE";
      message = "Service temporarily unavailable.";
    } else if (typeof error === "object" && error !== null && "type" in error) {
      if (error.type === "entity.parse.failed") {
        status = 400;
        code = "INVALID_JSON";
        message = "Invalid JSON body.";
      }
      if (error.type === "entity.too.large") {
        status = 413;
        code = "BODY_TOO_LARGE";
        message = "Request is too large.";
      }
    }
    if (status >= 500 && log)
      console.error(
        JSON.stringify({ level: "error", event: "request_failed", requestId: req.requestId, code }),
      );
    res.status(status).json({ error: { code, message }, requestId: req.requestId });
  });
  return app;
}
