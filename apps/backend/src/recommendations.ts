type Title = {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  publishedAt: Date | null;
  assets: { durationMs: number | null }[];
};
type Signal = {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  weight: number;
};
const stop = new Set([
  "the",
  "and",
  "with",
  "from",
  "this",
  "that",
  "about",
  "into",
  "through",
  "their",
  "short",
  "synthetic",
  "fictional",
]);
function terms(t: { title: string; description: string }) {
  return new Set(
    (t.title + " " + t.description)
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu)
      ?.filter((w) => !stop.has(w)) ?? [],
  );
}
function cosine(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n / Math.sqrt(a.size * b.size);
}
export function rank<T extends Title>(
  titles: T[],
  signals: Signal[],
  popularity: Map<string, number>,
  now = new Date(),
  limit = 12,
) {
  const seen = new Set(signals.map((s) => s.id));
  const profile = signals.map((s) => ({ ...s, words: terms(s) }));
  const weight = profile.reduce((n, s) => n + s.weight, 0);
  return titles
    .filter((t) => !seen.has(t.id))
    .map((t) => {
      const words = terms(t);
      let category = 0,
        similarity = 0;
      for (const s of profile) {
        if (s.categoryId === t.categoryId) category += s.weight;
        similarity += s.weight * cosine(words, s.words);
      }
      const affinity = weight ? category / weight : 0,
        text = weight ? similarity / weight : 0;
      const views = popularity.get(t.id) ?? 0;
      const age = Math.max(0, (now.getTime() - (t.publishedAt?.getTime() ?? 0)) / 86400000);
      const score =
        5 * affinity +
        3 * text +
        Math.min(2, Math.log1p(views) / 2) +
        0.5 * Math.exp(-age / 30) +
        (t.assets.length ? 1 : 0);
      const reason =
        affinity > 0
          ? "Matches your favorite categories"
          : text > 0
            ? "Similar to titles in your library"
            : views > 0
              ? "Popular in the last 30 days"
              : "Explore a published title";
      return { content: t, reason, score };
    })
    .sort((a, b) => b.score - a.score || a.content.id.localeCompare(b.content.id))
    .slice(0, limit);
}
