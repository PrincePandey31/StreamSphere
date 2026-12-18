import { randomBytes, createHash, randomUUID } from "node:crypto";
import { hash, verify, Algorithm } from "@node-rs/argon2";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Config } from "./config.js";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(12).max(128);
export const uuid = z.string().uuid();
export const publicUser = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  status: true,
  createdAt: true,
} as const;
export const roles = [
  "VIEWER",
  "CONTENT_EDITOR",
  "MEDIA_OPS",
  "SUBSCRIPTION_SUPPORT",
  "ADMIN",
] as const;
export function canManageSubscriptions(role: string) {
  return role === "ADMIN" || role === "SUBSCRIPTION_SUPPORT";
}
export const planSeeds = [
  {
    code: "FREE",
    name: "Free",
    pricePaise: 0,
    maxHeight: 480,
    maxDevices: 1,
    maxStreams: 1,
    premiumAccess: false,
  },
  {
    code: "BASIC",
    name: "Basic",
    pricePaise: 9900,
    maxHeight: 720,
    maxDevices: 2,
    maxStreams: 1,
    premiumAccess: true,
  },
  {
    code: "PREMIUM",
    name: "Premium",
    pricePaise: 19900,
    maxHeight: 1080,
    maxDevices: 4,
    maxStreams: 2,
    premiumAccess: true,
  },
  {
    code: "ULTIMATE",
    name: "Ultimate",
    pricePaise: 29900,
    maxHeight: 2160,
    maxDevices: 6,
    maxStreams: 4,
    premiumAccess: true,
  },
] as const;
type SubscriptionView = {
  status: string;
  startsAt: Date;
  expiresAt: Date | null;
  plan: {
    code: string;
    premiumAccess: boolean;
    maxDevices: number;
    maxStreams: number;
    maxHeight: number;
  };
};
export function entitlement(sub: SubscriptionView | null, now = new Date()) {
  const active = Boolean(
    sub &&
      sub.status === "ACTIVE" &&
      sub.startsAt <= now &&
      (sub.expiresAt === null ? sub.plan.code === "FREE" : sub.expiresAt > now),
  );
  return {
    active,
    planCode: sub?.plan.code ?? null,
    expiresAt: sub?.expiresAt ?? null,
    premiumAccess: !!(active && sub?.plan.premiumAccess),
    maxDevices: active ? sub!.plan.maxDevices : 0,
    maxStreams: active ? sub!.plan.maxStreams : 0,
    maxHeight: active ? sub!.plan.maxHeight : 0,
  };
}
export const newRefresh = () => randomBytes(48).toString("base64url");
export const digestRefresh = (token: string) => createHash("sha256").update(token).digest("hex");
export const hashPassword = (password: string) =>
  hash(password, { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = (stored: string, password: string) => verify(stored, password);
export function signAccess(config: Config, userId: string, sessionId: string) {
  return jwt.sign({ sid: sessionId }, config.JWT_SECRET, {
    algorithm: "HS256",
    issuer: "streamsphere",
    audience: "streamsphere-api",
    subject: userId,
    jwtid: randomUUID(),
    expiresIn: config.ACCESS_TOKEN_SECONDS,
  });
}
export function readAccess(config: Config, token: string) {
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "streamsphere",
      audience: "streamsphere-api",
    });
    return z.object({ sub: uuid, sid: uuid, exp: z.number().int(), jti: uuid }).parse(decoded);
  } catch {
    throw new ApiError(401, "INVALID_ACCESS_TOKEN", "Sign in again.");
  }
}
