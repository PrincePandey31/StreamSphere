"use client";
import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type User, type Device } from "../lib/api";
type Title = { id: string; title: string; assets?: { durationMs: number }[] };
type List = { id: string; name: string; items: { content: Title }[] };
type Stream = { id: string; url: string; positionMs: number; durationMs: number; revision: number };
const call = (path: string, method: string, body?: unknown) =>
  api(path, { method, body: JSON.stringify(body) }, true);
const lists = (user: User) => ({
  queryKey: ["private", user.id, "lists"],
  queryFn: () => api<List[]>("/playlists", {}, true),
});
function Player({ stream, title, close }: { stream: Stream; title: string; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null),
    [error, setError] = useState("");
  const revision = useRef(stream.revision),
    pending = useRef(Promise.resolve());
  function save() {
    const el = video.current;
    if (!el || !el.readyState) return;
    const completed = el.ended;
    const positionMs = completed
      ? stream.durationMs
      : Math.min(stream.durationMs, Math.round(el.currentTime * 1000));
    pending.current = pending.current
      .then(async () => {
        const result = await api<{ revision: number }>(
          "/playback/" + stream.id + "/progress",
          {
            method: "PUT",
            body: JSON.stringify({ positionMs, completed, revision: revision.current }),
          },
          true,
        );
        revision.current = result.revision;
      })
      .catch((e) => setError(e.message));
  }
  useEffect(() => {
    const el = video.current!;
    let disposed = false;
    let destroy = () => {};
    const fail = () =>
      setError("Playback interrupted. Close and reopen the player to check access.");
    void import("hls.js")
      .then(({ default: Hls }) => {
        if (disposed) return;
        if (Hls.isSupported()) {
          const h = new Hls();
          destroy = () => h.destroy();
          h.on(Hls.Events.ERROR, (_, d) => {
            if (d.fatal) fail();
          });
          h.loadSource(stream.url);
          h.attachMedia(el);
        } else if (el.canPlayType("application/vnd.apple.mpegurl")) el.src = stream.url;
        else fail();
      })
      .catch(fail);
    const timer = setInterval(() => {
      if (!el.paused) save();
    }, 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
      destroy();
    };
  }, [stream]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4"
    >
      <div className="mb-3 flex w-full max-w-4xl items-center justify-between">
        <h2 className="text-xl font-semibold">{title}</h2>
        <button
          className="secondary"
          onClick={() => {
            save();
            void pending.current.then(close);
          }}
        >
          Close player
        </button>
      </div>
      <video
        className="max-h-[70vh] w-full max-w-4xl"
        controls
        playsInline
        ref={video}
        onLoadedMetadata={(e) => {
          if (stream.positionMs > 0) e.currentTarget.currentTime = stream.positionMs / 1000;
        }}
        onPause={save}
        onEnded={save}
        onError={() => setError("Video unavailable. Reopen the player.")}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function Actions({
  user,
  title,
  allowSave = true,
}: {
  user: User;
  title: Title;
  allowSave?: boolean;
}) {
  const [stream, setStream] = useState<Stream | null>(null),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  const qc = useQueryClient(),
    query = useQuery({ ...lists(user), enabled: allowSave });
  async function play() {
    setBusy(true);
    setMsg("");
    try {
      const devices = await api<Device[]>("/devices", {}, true);
      const device = devices.find(
        (d) => d.externalId === localStorage.getItem("streamsphere-device"),
      );
      if (!device) throw new Error("Open Account and register this browser first.");
      setStream(
        await api<Stream>(
          "/playback",
          { method: "POST", body: JSON.stringify({ contentId: title.id, deviceId: device.id }) },
          true,
        ),
      );
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {title.assets?.length ? (
        <button className="btn" disabled={busy} onClick={play}>
          Watch
        </button>
      ) : (
        <span className="muted">Preview only</span>
      )}
      {allowSave && (
        <select
          className="field max-w-[180px]"
          aria-label={"Save " + title.title}
          value=""
          onChange={async (e) => {
            const id = e.target.value;
            if (!id) return;
            try {
              await call("/playlists/" + id + "/items/" + title.id, "PUT");
              setMsg("Saved");
              await qc.invalidateQueries({ queryKey: lists(user).queryKey });
              await qc.invalidateQueries({ queryKey: ["private", user.id, "recommendations"] });
            } catch (e) {
              setMsg((e as Error).message);
            }
          }}
        >
          <option value="">
            {query.data?.length ? "Save to playlist" : "Create a playlist in Library"}
          </option>
          {query.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      {msg && (
        <p role="status" className="text-sm">
          {msg}
        </p>
      )}
      {stream && (
        <Player
          stream={stream}
          title={title.title}
          close={() => {
            setStream(null);
            void call("/playback/" + stream.id, "DELETE").catch(() =>
              setMsg("Session will expire automatically."),
            );
            void qc.invalidateQueries({ queryKey: ["private", user.id, "history"] });
            void qc.invalidateQueries({ queryKey: ["private", user.id, "recommendations"] });
          }}
        />
      )}
    </div>
  );
}
export function Library({ user }: { user: User }) {
  const [name, setName] = useState(""),
    [error, setError] = useState("");
  const qc = useQueryClient(),
    query = useQuery(lists(user));
  const history = useQuery({
    queryKey: ["private", user.id, "history"],
    queryFn: () => api<{ content: Title; positionMs: number }[]>("/history", {}, true),
  });
  async function change(path: string, method = "DELETE", body?: unknown) {
    try {
      setError("");
      await call(path, method, body);
      if (body) setName("");
      await qc.invalidateQueries({ queryKey: ["private", user.id] });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function row(t: Title, path: string, seconds?: number) {
    return (
      <div
        key={t.id}
        className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 py-3"
      >
        <span>
          {t.title} {seconds !== undefined && (seconds ? " · " + seconds + "s" : " · Watch again")}
        </span>
        <Actions title={t} user={user} allowSave={false} />
        <button className="secondary" onClick={() => void change(path)}>
          Remove
        </button>
      </div>
    );
  }
  return (
    <section className="space-y-6">
      <h1 className="text-3xl font-bold">My library</h1>
      <p role="status">{error || history.error?.message || query.error?.message}</p>
      <div className="panel">
        <h2 className="text-xl font-bold">Watch history</h2>
        {history.data?.map((h) =>
          row(h.content, "/history/" + h.content.id, Math.floor(h.positionMs / 1000)),
        )}
        {history.data?.length === 0 && <p className="muted">No viewing history yet.</p>}
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void change("/playlists", "POST", { name });
        }}
      >
        <input
          className="field max-w-xs"
          required
          maxLength={80}
          placeholder="Playlist name"
          aria-label="Playlist name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn">Create playlist</button>
      </form>
      {query.data?.map((l) => (
        <article className="panel" key={l.id}>
          <div className="flex justify-between">
            <h2 className="text-xl font-bold">{l.name}</h2>
            <button
              className="secondary"
              onClick={() => {
                if (window.confirm("Delete this playlist?")) void change("/playlists/" + l.id);
              }}
            >
              Delete playlist
            </button>
          </div>
          {l.items.map(({ content: t }) => row(t, "/playlists/" + l.id + "/items/" + t.id))}
          {!l.items.length && <p className="muted">Save titles from Browse.</p>}
        </article>
      ))}
    </section>
  );
}
