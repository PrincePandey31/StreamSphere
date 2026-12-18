import type { Express, RequestHandler, Response, Request } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ApiError, uuid } from "./domain.js";
import { lockUser } from "./auth.js";
import { enforceRateLimit, type Dependencies } from "./infrastructure.js";
import type { Config } from "./config.js";
const ok = (res: Response, data: unknown, status = 200) =>
  res.status(status).json({ data, requestId: res.req.requestId });
const select = {
  id: true,
  requestKey: true,
  planCode: true,
  amountPaise: true,
  currency: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  settledAt: true,
  subscriptionExpiresAt: true,
} satisfies Prisma.SandboxPaymentSelect;
const paid = z.enum(["BASIC", "PREMIUM", "ULTIMATE"]);
const day = 86400000;
export function billing(
  app: Express,
  config: Config,
  { db, redis }: Dependencies,
  auth: RequestHandler,
) {
  const v = "/api/v1/billing";
  function sandbox() {
    if (!config.SANDBOX_PAYMENTS_ENABLED)
      throw new ApiError(503, "SANDBOX_DISABLED", "Sandbox payments are disabled.");
  }
  async function account(tx: Prisma.TransactionClient, req: Request) {
    const userId = req.actor!.id;
    await lockUser(tx, userId);
    const user = await tx.user.findUnique({ where: { id: userId } });
    const valid = await tx.authSession.findFirst({
      where: { id: req.sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!user || user.status !== "ACTIVE" || !valid)
      throw new ApiError(401, "SESSION_REVOKED", "Sign in again.");
    return user;
  }
  app.get(v + "/orders", auth, async (req, res) =>
    ok(res, {
      enabled: config.SANDBOX_PAYMENTS_ENABLED,
      mode: "SANDBOX",
      orders: await db.sandboxPayment.findMany({
        where: { userId: req.actor!.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select,
        take: 100,
      }),
    }),
  );
  app.post(v + "/orders", auth, async (req, res) => {
    sandbox();
    const { planCode, requestKey } = z
      .object({ planCode: paid, requestKey: uuid })
      .strict()
      .parse(req.body);
    await enforceRateLimit(redis, "streamsphere:billing:create:" + req.actor!.id, 30, 60);
    const result = await db.$transaction(async (tx) => {
      const user = await account(tx, req);
      const prior = await tx.sandboxPayment.findUnique({
        where: { userId_requestKey: { userId: user.id, requestKey } },
        select,
      });
      if (prior) {
        if (prior.planCode !== planCode)
          throw new ApiError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "This request key belongs to another plan.",
          );
        return { order: prior, reused: true };
      }
      const plan = await tx.plan.findUnique({ where: { code: planCode } });
      if (!plan || plan.pricePaise <= 0)
        throw new ApiError(404, "PLAN_NOT_FOUND", "Paid plan unavailable.");
      const now = new Date();
      const order = await tx.sandboxPayment.create({
        data: {
          userId: user.id,
          requestKey,
          planCode,
          amountPaise: plan.pricePaise,
          currency: "INR",
          createdAt: now,
          expiresAt: new Date(now.getTime() + 15 * 60000),
        },
        select,
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: "SANDBOX_ORDER_CREATED",
          targetId: order.id,
          requestId: req.requestId,
          details: { planCode, amountPaise: plan.pricePaise },
        },
      });
      return { order, reused: false };
    });
    return ok(res, result.order, result.reused ? 200 : 201);
  });
  // This route intentionally simulates a payment provider. No external charge or card information is accepted.
  app.post(v + "/orders/:id/simulate", auth, async (req, res) => {
    sandbox();
    const id = uuid.parse(req.params.id),
      { outcome } = z
        .object({ outcome: z.enum(["SUCCEEDED", "FAILED"]) })
        .strict()
        .parse(req.body);
    await enforceRateLimit(redis, "streamsphere:billing:settle:" + req.actor!.id, 30, 60);
    const result = await db.$transaction(async (tx) => {
      const user = await account(tx, req);
      const order = await tx.sandboxPayment.findFirst({
        where: { id, userId: user.id },
        include: { plan: true },
      });
      if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", "Payment order unavailable.");
      if (order.status !== "PENDING") {
        if (order.status !== outcome && order.status !== "EXPIRED")
          throw new ApiError(409, "ORDER_FINALIZED", "Order already finalized.");
        return tx.sandboxPayment.findUniqueOrThrow({ where: { id }, select });
      }
      const now = new Date();
      if (order.expiresAt <= now) {
        return tx.sandboxPayment.update({
          where: { id },
          data: { status: "EXPIRED", settledAt: now },
          select,
        });
      }
      let subscriptionExpiresAt: Date | null = null;
      if (outcome === "SUCCEEDED") {
        const prior = await tx.subscription.findUnique({ where: { userId: user.id } });
        const base =
          prior?.planCode === order.planCode &&
          prior.status === "ACTIVE" &&
          prior.startsAt <= now &&
          prior.expiresAt &&
          prior.expiresAt > now
            ? prior.expiresAt
            : now;
        subscriptionExpiresAt = new Date(base.getTime() + 30 * day);
        // Keep device and stream limits consistent with staff plan changes.
        const devices = await tx.device.findMany({
          where: { userId: user.id, revokedAt: null },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        const excess = devices.slice(order.plan.maxDevices).map((d) => d.id);
        if (excess.length)
          await tx.device.updateMany({ where: { id: { in: excess } }, data: { revokedAt: now } });
        await tx.playbackSession.updateMany({
          where: { userId: user.id, status: "ACTIVE" },
          data: { status: "ENDED" },
        });
        const data = {
          planCode: order.planCode,
          status: "ACTIVE" as const,
          startsAt: now,
          expiresAt: subscriptionExpiresAt,
        };
        await tx.subscription.upsert({
          where: { userId: user.id },
          create: { userId: user.id, ...data },
          update: data,
        });
      }
      const final = await tx.sandboxPayment.update({
        where: { id },
        data: { status: outcome, settledAt: now, subscriptionExpiresAt },
        select,
      });
      const amount = (order.amountPaise / 100).toFixed(2);
      const subject =
        outcome === "SUCCEEDED"
          ? "StreamSphere sandbox subscription receipt"
          : "StreamSphere sandbox payment failed";
      const body = [
        "Sandbox notification — no money was charged.",
        "Order: " + id,
        "Plan: " + order.planCode,
        "Amount: INR " + amount,
        "Status: " + outcome,
        subscriptionExpiresAt
          ? "Subscription expiry: " + subscriptionExpiresAt.toISOString()
          : "Subscription was unchanged.",
      ].join("\n");
      // Durable local email capture in the same transaction; never dispatch to external addresses.
      await tx.emailCapture.create({
        data: { paymentId: id, userId: user.id, recipient: user.email, subject, body },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: "SANDBOX_PAYMENT_" + outcome,
          targetId: id,
          requestId: req.requestId,
          details: { planCode: order.planCode, amountPaise: order.amountPaise },
        },
      });
      return final;
    });
    return ok(res, result);
  });
  app.get("/api/v1/notifications", auth, async (req, res) =>
    ok(res, {
      transport: "LOCAL_EMAIL_CAPTURE",
      items: await db.emailCapture.findMany({
        where: { userId: req.actor!.id },
        select: {
          id: true,
          paymentId: true,
          recipient: true,
          subject: true,
          body: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    }),
  );
}
