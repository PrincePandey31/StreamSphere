import { describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { canEdit, canUpload, isMp4, createContentSchema } from "../src/media-routes.js";
import { createApp } from "../src/app.js";
import { config, fakeDependencies } from "./helpers.js";
describe("media permissions and input", () => {
  it("separates editor and operator permissions", () => {
    expect(canEdit("CONTENT_EDITOR")).toBe(true);
    expect(canUpload("CONTENT_EDITOR")).toBe(false);
    expect(canEdit("MEDIA_OPS")).toBe(false);
    expect(canUpload("MEDIA_OPS")).toBe(true);
    expect(canUpload("ADMIN") && canEdit("ADMIN")).toBe(true);
    expect(canEdit("VIEWER") || canUpload("SUBSCRIPTION_SUPPORT")).toBe(false);
  });
  it("checks MP4 signature and episode shape", () => {
    expect(isMp4(Buffer.from("0000ftyp0000"))).toBe(true);
    expect(isMp4(Buffer.from("invalid"))).toBe(false);
    const data = {
      slug: "test-title",
      title: "Test",
      description: "Synthetic",
      accessTier: "FREE",
      categoryId: randomUUID(),
    };
    expect(createContentSchema.safeParse({ ...data, type: "EPISODE" }).success).toBe(false);
    expect(
      createContentSchema.safeParse({
        ...data,
        type: "EPISODE",
        seriesId: randomUUID(),
        seasonNumber: 1,
        episodeNumber: 1,
      }).success,
    ).toBe(true);
    expect(
      createContentSchema.safeParse({ ...data, type: "MOVIE", seriesId: randomUUID() }).success,
    ).toBe(false);
  });
  it("requires authentication before reading or uploading", async () => {
    const app = createApp(config, fakeDependencies(), { log: false });
    await request(app).get("/api/v1/studio/contents").expect(401);
    await request(app)
      .post("/api/v1/studio/contents/" + randomUUID() + "/assets")
      .type("video/mp4")
      .send(Buffer.from("0000ftyp0000"))
      .expect(401);
  });
});
