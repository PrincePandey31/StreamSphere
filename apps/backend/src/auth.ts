import type { Prisma, PrismaClient } from "@prisma/client";
import type { Config } from "./config.js";
import {
  ApiError,
  digestRefresh,
  hashPassword,
  newRefresh,
  publicUser,
  signAccess,
  verifyPassword,
} from "./domain.js";
export async function lockUser(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
}
type SessionUser = Prisma.UserGetPayload<{ select: typeof publicUser }>;
type AuthResult = { user: SessionUser; accessToken: string; refreshToken: string; expiresAt: Date };
async function createSession(
  tx: Prisma.TransactionClient,
  config: Config,
  user: SessionUser,
): Promise<AuthResult> {
  const refreshToken = newRefresh(),
    expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_DAYS * 86400000);
  const session = await tx.authSession.create({
    data: {
      userId: user.id,
      expiresAt,
      tokens: { create: { digest: digestRefresh(refreshToken) } },
    },
  });
  return { user, accessToken: signAccess(config, user.id, session.id), refreshToken, expiresAt };
}
export async function register(
  db: PrismaClient,
  config: Config,
  data: { email: string; displayName: string; password: string },
) {
  const passwordHash = await hashPassword(data.password);
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: data.email,
        displayName: data.displayName,
        passwordHash,
        subscription: { create: { planCode: "FREE" } },
      },
      select: publicUser,
    });
    await tx.auditLog.create({
      data: { actorId: user.id, action: "ACCOUNT_REGISTERED", targetId: user.id },
    });
    return createSession(tx, config, user);
  });
}
let dummyHash: Promise<string> | undefined;
export async function login(db: PrismaClient, config: Config, email: string, password: string) {
  const record = await db.user.findUnique({ where: { email } });
  const hashed = record?.passwordHash ?? (await (dummyHash ??= hashPassword(newRefresh())));
  const valid = await verifyPassword(hashed, password).catch(() => false);
  if (!record || !valid || record.status !== "ACTIVE")
    throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  return db.$transaction(async (tx) => {
    await lockUser(tx, record.id);
    const current = await tx.user.findUnique({
      where: { id: record.id },
      select: { ...publicUser, passwordHash: true },
    });
    if (!current || current.status !== "ACTIVE" || current.passwordHash !== record.passwordHash)
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    const { passwordHash: _, ...user } = current;
    return createSession(tx, config, user);
  });
}
export async function rotate(
  db: PrismaClient,
  config: Config,
  token: string,
  requestId: string,
): Promise<AuthResult> {
  const digest = digestRefresh(token);
  const initial = await db.refreshToken.findUnique({
    where: { digest },
    include: { session: true },
  });
  if (!initial) throw new ApiError(401, "INVALID_REFRESH_TOKEN", "Sign in again.");
  const result = await db.$transaction(async (tx) => {
    await lockUser(tx, initial.session.userId);
    await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id = ${initial.sessionId}::uuid FOR UPDATE`;
    const row = await tx.refreshToken.findUnique({
      where: { digest },
      include: { session: { include: { user: { select: publicUser } } } },
    });
    const now = new Date();
    if (
      !row ||
      row.session.revokedAt ||
      row.session.expiresAt <= now ||
      row.session.user.status !== "ACTIVE"
    )
      return null;
    if (row.consumedAt) {
      await tx.authSession.update({ where: { id: row.sessionId }, data: { revokedAt: now } });
      await tx.auditLog.create({
        data: {
          actorId: row.session.userId,
          action: "REFRESH_REPLAY_REVOKED",
          targetId: row.sessionId,
          requestId,
        },
      });
      return null; // commit revocation before responding with an error
    }
    const refreshToken = newRefresh();
    await tx.refreshToken.update({ where: { id: row.id }, data: { consumedAt: now } });
    await tx.refreshToken.create({
      data: { sessionId: row.sessionId, digest: digestRefresh(refreshToken) },
    });
    return {
      user: row.session.user,
      accessToken: signAccess(config, row.session.userId, row.sessionId),
      refreshToken,
      expiresAt: row.session.expiresAt,
    };
  });
  if (!result) throw new ApiError(401, "INVALID_REFRESH_TOKEN", "Sign in again.");
  return result;
}
export async function logout(db: PrismaClient, token: string | undefined) {
  if (!token) return;
  const row = await db.refreshToken.findUnique({
    where: { digest: digestRefresh(token) },
    include: { session: true },
  });
  if (!row) return;
  await db.$transaction(async (tx) => {
    await lockUser(tx, row.session.userId);
    await tx.authSession.updateMany({
      where: { id: row.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}
