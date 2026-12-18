CREATE TYPE "SandboxPaymentStatus" AS ENUM ('PENDING','SUCCEEDED','FAILED','EXPIRED');
ALTER TABLE "PlaybackSession" ADD COLUMN "completedAt" TIMESTAMPTZ(3);
CREATE INDEX "PlaybackSession_createdAt_idx" ON "PlaybackSession"("createdAt");
CREATE INDEX "PlaybackSession_contentId_createdAt_idx" ON "PlaybackSession"("contentId","createdAt");
CREATE TABLE "SandboxPayment" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "requestKey" UUID NOT NULL,
  "planCode" TEXT NOT NULL REFERENCES "Plan"("code") ON DELETE RESTRICT,
  "amountPaise" INTEGER NOT NULL CHECK ("amountPaise" > 0),
  "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" = 'INR'),
  "status" "SandboxPaymentStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "settledAt" TIMESTAMPTZ(3),
  "subscriptionExpiresAt" TIMESTAMPTZ(3),
  CONSTRAINT "sandbox_payment_expiry" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "sandbox_payment_status_shape" CHECK (("status" = 'PENDING' AND "settledAt" IS NULL AND "subscriptionExpiresAt" IS NULL) OR ("status" = 'SUCCEEDED' AND "settledAt" IS NOT NULL AND "subscriptionExpiresAt" IS NOT NULL) OR ("status" IN ('FAILED','EXPIRED') AND "settledAt" IS NOT NULL AND "subscriptionExpiresAt" IS NULL)),
  UNIQUE ("userId","requestKey")
);
CREATE INDEX "SandboxPayment_userId_createdAt_idx" ON "SandboxPayment"("userId","createdAt");
CREATE INDEX "SandboxPayment_status_settledAt_idx" ON "SandboxPayment"("status","settledAt");
CREATE TABLE "EmailCapture" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "paymentId" UUID UNIQUE NOT NULL REFERENCES "SandboxPayment"("id") ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "recipient" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "EmailCapture_userId_createdAt_idx" ON "EmailCapture"("userId","createdAt");
