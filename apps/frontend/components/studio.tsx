"use client";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type User, type Paginated } from "../lib/api";
type Category = { id: string; name: string; slug: string };
type Job = { id: string; attempts: number; status: string; lastErrorCode: string | null };
type Asset = {
  id: string;
  status: string;
  durationMs: number | null;
  jobs: Job[];
  renditions: { height: number; bitrateKbps: number }[];
  thumbnails: { offsetMs: number }[];
};
type Title = {
  id: string;
  slug: string;
  title: string;
  description: string;
  accessTier: string;
  type: string;
  status: string;
  categoryId: string;
  assets: Asset[];
};
const json = (method: string, data: unknown) => ({ method, body: JSON.stringify(data) });
export function Studio({ user }: { user: User }) {
  const editor = ["ADMIN", "CONTENT_EDITOR"].includes(user.role),
    operator = ["ADMIN", "MEDIA_OPS"].includes(user.role);
  const qc = useQueryClient();
  const [page, setPage] = useState(1),
    [q, setQ] = useState(""),
    [selected, setSelected] = useState<Title | null>(null);
  const [title, setTitle] = useState(""),
    [slug, setSlug] = useState(""),
    [description, setDescription] = useState(""),
    [type, setType] = useState("MOVIE"),
    [category, setCategory] = useState(""),
    [tier, setTier] = useState("FREE"),
    [seriesId, setSeriesId] = useState(""),
    [season, setSeason] = useState("1"),
    [episode, setEpisode] = useState("1");
  const [categoryName, setCategoryName] = useState(""),
    [categorySlug, setCategorySlug] = useState("");
  const [file, setFile] = useState<File | null>(null),
    [uploadTo, setUploadTo] = useState(""),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [error, setError] = useState("");
  const list = useQuery({
    queryKey: ["private", user.id, "studio", page, q],
    queryFn: () =>
      api<Paginated<Title>>(
        "/studio/contents?" + new URLSearchParams({ page: String(page), q }),
        {},
        true,
      ),
    refetchInterval: 3000,
  });
  const categories = useQuery({
    queryKey: ["private", user.id, "studio-categories"],
    queryFn: () => api<Category[]>("/studio/categories", {}, true),
  });
  async function perform(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
      setStatus(success);
      await qc.invalidateQueries({ queryKey: ["private", user.id] });
      await qc.invalidateQueries({ queryKey: ["catalog"] });
      await qc.invalidateQueries({ queryKey: ["categories"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  function edit(value: Title | null) {
    setSelected(value);
    setTitle(value?.title ?? "");
    setSlug(value?.slug ?? "");
    setDescription(value?.description ?? "");
    setCategory(value?.categoryId ?? "");
    setTier(value?.accessTier ?? "FREE");
    setType(value?.type ?? "MOVIE");
    setSeriesId("");
    setSeason("1");
    setEpisode("1");
  }
  function save(e: FormEvent) {
    e.preventDefault();
    const fields = { title, slug, description, categoryId: category, accessTier: tier };
    const data = selected
      ? fields
      : {
          ...fields,
          type,
          ...(type === "EPISODE"
            ? { seriesId, seasonNumber: Number(season), episodeNumber: Number(episode) }
            : {}),
        };
    void perform(
      () =>
        api(
          "/studio/contents" + (selected ? "/" + selected.id : ""),
          json(selected ? "PATCH" : "POST", data),
          true,
        ),
      selected ? "Title updated." : "Draft created.",
    );
  }
  function upload(e: FormEvent) {
    e.preventDefault();
    if (!file || !uploadTo) return;
    if (file.size > 32 * 1024 * 1024) {
      setError("MP4 exceeds 32 MiB.");
      return;
    }
    void perform(
      () =>
        api(
          "/studio/contents/" + uploadTo + "/assets",
          { method: "POST", headers: { "Content-Type": "video/mp4" }, body: file },
          true,
        ),
      "Upload accepted. The worker will process it.",
    );
  }
  return (
    <section>
      <h1 className="text-3xl font-bold">Content Studio</h1>
      <p className="muted mt-2">
        Create titles, queue authorized MP4 files and review private media processing.
      </p>
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-rose-950 p-3 text-rose-200">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="mt-4 rounded-lg bg-emerald-950 p-3 text-emerald-200">
          {status}
        </p>
      )}
      {editor && (
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <form className="panel space-y-3 md:col-span-2" onSubmit={save}>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">{selected ? "Edit title" : "Create draft"}</h2>
              {selected && (
                <button className="secondary" type="button" onClick={() => edit(null)}>
                  New draft
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="label">
                Title
                <input
                  className="field mt-1"
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="label">
                Slug
                <input
                  className="field mt-1"
                  required
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  maxLength={80}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </label>
              <label className="label">
                Category
                <select
                  className="field mt-1"
                  value={category}
                  required
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">Choose category</option>
                  {categories.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="label">
                Access
                <select
                  className="field mt-1"
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                >
                  <option>FREE</option>
                  <option>PREMIUM</option>
                </select>
              </label>
              {!selected && (
                <label className="label">
                  Type
                  <select
                    className="field mt-1"
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    <option>MOVIE</option>
                    <option>SERIES</option>
                    <option>EPISODE</option>
                  </select>
                </label>
              )}
              {!selected && type === "EPISODE" && (
                <>
                  <label className="label">
                    Parent series ID
                    <input
                      className="field mt-1"
                      required
                      value={seriesId}
                      onChange={(e) => setSeriesId(e.target.value)}
                    />
                  </label>
                  <label className="label">
                    Season
                    <input
                      className="field mt-1"
                      type="number"
                      min="1"
                      required
                      value={season}
                      onChange={(e) => setSeason(e.target.value)}
                    />
                  </label>
                  <label className="label">
                    Episode
                    <input
                      className="field mt-1"
                      type="number"
                      min="1"
                      required
                      value={episode}
                      onChange={(e) => setEpisode(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
            <label className="label">
              Description
              <textarea
                className="field mt-1"
                required
                maxLength={2000}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <button className="btn" disabled={busy}>
              {selected ? "Save changes" : "Create draft"}
            </button>
          </form>
          <form
            className="panel space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void perform(
                () =>
                  api(
                    "/studio/categories",
                    json("POST", { name: categoryName, slug: categorySlug }),
                    true,
                  ),
                "Category created.",
              );
            }}
          >
            <h2 className="text-xl font-bold">New category</h2>
            <label className="label">
              Name
              <input
                className="field mt-1"
                required
                maxLength={80}
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
              />
            </label>
            <label className="label">
              Slug
              <input
                className="field mt-1"
                required
                maxLength={80}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
              />
            </label>
            <button className="secondary" disabled={busy}>
              Add category
            </button>
            {categories.error && <p className="text-rose-300">{categories.error.message}</p>}
          </form>
        </div>
      )}
      {operator && (
        <form className="panel mt-5 space-y-3" onSubmit={upload}>
          <h2 className="text-xl font-bold">Upload video</h2>
          <p className="muted">
            MP4 only · up to 32 MiB · 120 seconds · 1080p maximum. Use original or authorized
            footage.
          </p>
          <label className="label">
            Title ID
            <input
              className="field mt-1"
              required
              value={uploadTo}
              onChange={(e) => setUploadTo(e.target.value)}
              placeholder="Choose a title below"
            />
          </label>
          <label className="label">
            Source file
            <input
              className="field mt-1"
              type="file"
              accept="video/mp4,.mp4"
              required
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <button className="btn" disabled={busy || !file}>
            Queue processing
          </button>
        </form>
      )}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Catalog and jobs</h2>
        <input
          className="field max-w-xs"
          aria-label="Search studio titles"
          placeholder="Search titles"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </div>
      {list.error ? (
        <p role="alert" className="mt-3 text-rose-300">
          {list.error.message}
        </p>
      ) : list.isPending ? (
        <p className="mt-3 muted">Loading…</p>
      ) : list.data.items.length === 0 ? (
        <p className="muted mt-3">No titles found.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {list.data.items.map((c) => (
            <article key={c.id} className="panel">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">{c.title}</h3>
                  <p className="muted">
                    {c.type} · {c.accessTier} · {c.status}
                  </p>
                  <p className="break-all text-xs text-slate-400">{c.id}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {editor && (
                    <>
                      <button className="secondary" disabled={busy} onClick={() => edit(c)}>
                        Edit
                      </button>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void perform(
                            () =>
                              api(
                                "/studio/contents/" + c.id + "/publication",
                                json("PATCH", {
                                  status: c.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
                                }),
                                true,
                              ),
                            "Publication updated.",
                          )
                        }
                      >
                        {c.status === "PUBLISHED" ? "Unpublish" : "Publish"}
                      </button>
                    </>
                  )}
                  {operator && c.type !== "SERIES" && (
                    <button className="secondary" onClick={() => setUploadTo(c.id)}>
                      Select for upload
                    </button>
                  )}
                </div>
              </div>
              {c.assets.length === 0 ? (
                <p className="mt-3 text-sm text-slate-400">No uploaded assets.</p>
              ) : (
                c.assets.map((a) => (
                  <div key={a.id} className="mt-3 border-t border-white/10 pt-3 text-sm">
                    <p className="font-semibold">
                      {a.status}{" "}
                      {a.durationMs ? " · " + Math.round(a.durationMs / 1000) + " s" : ""}{" "}
                      {a.renditions.length
                        ? " · " + a.renditions.map((r) => r.height + "p").join(", ")
                        : ""}
                    </p>
                    {a.jobs.map((j) => (
                      <div key={j.id} className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="muted">
                          {j.status} · attempt {j.attempts}/3{" "}
                          {j.lastErrorCode && " · " + j.lastErrorCode}
                        </span>
                        {operator && j.status === "FAILED" && j.attempts < 3 && (
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              void perform(
                                () =>
                                  api("/studio/jobs/" + j.id + "/retry", json("POST", {}), true),
                                "Retry queued.",
                              )
                            }
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    ))}
                    {a.thumbnails.length > 0 && (
                      <p className="muted">Thumbnail generated · private storage</p>
                    )}
                  </div>
                ))
              )}
            </article>
          ))}
        </div>
      )}
      <div className="mt-4 flex gap-3">
        <button className="secondary" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
          Previous
        </button>
        <button
          className="secondary"
          disabled={!list.data || page * list.data.pageSize >= list.data.total}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
