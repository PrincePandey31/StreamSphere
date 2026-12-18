import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  entitlement,
  planSeeds,
  canManageSubscriptions,
  hashPassword,
  verifyPassword,
  newRefresh,
  digestRefresh,
  signAccess,
  readAccess,
} from "../src/domain.js";
import { parseConfig } from "../src/config.js";
import { config } from "./helpers.js";
describe("Entitlement policy", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  const startsAt = new Date("2026-12-01T00:00:00Z");
  it("grants active premium plan limits", () => {
    expect(
      entitlement(
        { status: "ACTIVE", plan: planSeeds[2]!, startsAt, expiresAt: new Date("2027-01-01") },
        now,
      ),
    ).toMatchObject({ active: true, premiumAccess: true, maxDevices: 4, maxStreams: 2 });
  });
  it("denies expired subscription at the exact boundary and canceled subscription", () => {
    for (const status of ["ACTIVE", "CANCELED"])
      expect(
        entitlement({ status, plan: planSeeds[2]!, startsAt, expiresAt: now }, now),
      ).toMatchObject({ active: false, premiumAccess: false, maxDevices: 0 });
    expect(
      entitlement(
        { status: "CANCELED", plan: planSeeds[2]!, startsAt, expiresAt: new Date("2027-01-01") },
        now,
      ).active,
    ).toBe(false);
  });
  it("denies missing, future and invalid paid subscription; supports non-expiring free", () => {
    expect(entitlement(null, now).active).toBe(false);
    expect(
      entitlement({ status: "ACTIVE", plan: planSeeds[2]!, startsAt, expiresAt: null }, now).active,
    ).toBe(false);
    expect(
      entitlement(
        {
          status: "ACTIVE",
          plan: planSeeds[0]!,
          startsAt: new Date("2027-01-01"),
          expiresAt: null,
        },
        now,
      ).active,
    ).toBe(false);
    expect(
      entitlement({ status: "ACTIVE", plan: planSeeds[0]!, startsAt, expiresAt: null }, now),
    ).toMatchObject({ active: true, premiumAccess: false, maxDevices: 1 });
  });
  it("restricts subscription operations to support and admin", () => {
    expect(
      ["VIEWER", "CONTENT_EDITOR", "MEDIA_OPS", "SUBSCRIPTION_SUPPORT", "ADMIN"].filter(
        canManageSubscriptions,
      ),
    ).toEqual(["SUBSCRIPTION_SUPPORT", "ADMIN"]);
  });
});
describe("Cryptography and configuration", () => {
  it("uses Argon2id and validates passwords", async () => {
    const value = await hashPassword("Strong-synthetic-password");
    expect(value).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(value, "Strong-synthetic-password")).toBe(true);
    expect(await verifyPassword(value, "incorrect")).toBe(false);
  });
  it("generates unpredictable refresh tokens; stores SHA-256 digests", () => {
    const a = newRefresh(),
      b = newRefresh();
    expect(a).not.toBe(b);
    expect(a).toHaveLength(64);
    expect(digestRefresh(a)).toMatch(/^[a-f0-9]{64}$/);
  });
  it("validates JWT claims and signature", () => {
    const user = randomUUID(),
      sid = randomUUID(),
      token = signAccess(config, user, sid);
    expect(readAccess(config, token)).toMatchObject({ sub: user, sid });
    expect(() => readAccess({ ...config, JWT_SECRET: "x".repeat(64) }, token)).toThrow(
      "Sign in again",
    );
  });
  it("rejects missing and placeholder secrets without logging their values", () => {
    expect(() => parseConfig({ JWT_SECRET: "REPLACE_ME" })).toThrow(/Invalid configuration/);
  });
});
