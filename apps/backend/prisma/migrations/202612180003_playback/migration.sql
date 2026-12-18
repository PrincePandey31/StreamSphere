ALTER TABLE "PlaybackSession" ADD COLUMN "authId" UUID REFERENCES "AuthSession"(id) ON DELETE CASCADE, ADD COLUMN "assetId" UUID REFERENCES "MediaAsset"(id) ON DELETE RESTRICT;
CREATE INDEX "PlaybackSession_authId_idx" ON "PlaybackSession"("authId");
