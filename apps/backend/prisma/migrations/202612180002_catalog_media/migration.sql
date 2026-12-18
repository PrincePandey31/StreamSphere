ALTER TABLE "MediaAsset" ADD COLUMN "masterKey" TEXT;
ALTER TABLE "ProcessingJob" ADD COLUMN "leaseId" UUID, ADD COLUMN "leaseUntil" TIMESTAMPTZ(3);
CREATE INDEX "ProcessingJob_status_leaseUntil_idx" ON "ProcessingJob"("status", "leaseUntil");
