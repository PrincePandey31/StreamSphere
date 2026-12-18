import { describe, it, expect } from "vitest";
import { rank } from "../src/recommendations.js";
const now = new Date("2026-12-18T00:00:00Z");
const item = (id: string, categoryId: string, description: string, ready = false) => ({
  id,
  title: id,
  categoryId,
  description,
  publishedAt: now,
  assets: ready ? [{ durationMs: 1000 }] : [],
});
describe("content-based ranking", () => {
  it("uses category and overlapping terms, excludes seen titles", () => {
    const seen = item("already", "science", "orbital research crew");
    const matching = item("match", "science", "orbital research expedition");
    const other = item("other", "travel", "mountain route", true);
    const result = rank([other, seen, matching], [{ ...seen, weight: 3 }], new Map(), now);
    expect(result.map((r) => r.content.id)).toEqual(["match", "other"]);
    expect(result[0]?.reason).toContain("categories");
  });
  it("uses popularity, availability and deterministic ties without history", () => {
    const candidates = [
      item("z", "a", "nothing"),
      item("a", "b", "nothing"),
      item("clip", "c", "clip", true),
      item("popular", "d", "popular", true),
    ];
    expect(rank(candidates, [], new Map([["popular", 10]]), now).map((r) => r.content.id)).toEqual([
      "popular",
      "clip",
      "a",
      "z",
    ]);
    expect(rank([], [], new Map(), now)).toEqual([]);
  });
});
