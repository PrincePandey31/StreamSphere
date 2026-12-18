import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Dependencies } from "./infrastructure.js";
import type { Config } from "./config.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const execute = promisify(execFile);
const manifestSchema = z
  .object({
    durationMs: z.number().int().positive().max(120000),
    renditions: z
      .array(
        z
          .object({
            height: z.number().int().min(144).max(720),
            width: z.number().int().positive().max(1920),
            bitrateKbps: z.number().int().positive(),
            playlist: z.string().regex(/^v\d+\.m3u8$/),
            segments: z
              .array(z.string().regex(/^v\d+-\d{5}\.ts$/))
              .min(1)
              .max(40),
          })
          .strict(),
      )
      .min(1)
      .max(2),
    thumbnail: z.literal("thumbnail.jpg"),
    offsetMs: z.number().int().nonnegative().max(120000),
  })
  .strict();
export async function claimJob(db: Dependencies["db"]) {
  return db.$transaction(async (tx) => {
    // Recover abandoned claims; lease fencing prevents stale workers committing.
    const expired = await tx.$queryRaw<{ id: string; assetId: string }[]>`
       SELECT id, "assetId" FROM "ProcessingJob"
       WHERE status='RUNNING' AND "leaseUntil" <= now() FOR UPDATE SKIP LOCKED`;
    for (const job of expired) {
      await tx.processingJob.update({
        where: { id: job.id },
        data: { status: "FAILED", leaseId: null, leaseUntil: null, lastErrorCode: "LEASE_EXPIRED" },
      });
      await tx.mediaAsset.update({ where: { id: job.assetId }, data: { status: "FAILED" } });
    }
    const next = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "ProcessingJob" WHERE status='QUEUED' AND kind='TRANSCODE' AND attempts<3
      ORDER BY "createdAt",id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!next.length) return null;
    const job = await tx.processingJob.update({
      where: { id: next[0]!.id },
      data: {
        status: "RUNNING",
        attempts: { increment: 1 },
        leaseId: randomUUID(),
        leaseUntil: new Date(Date.now() + 20 * 60 * 1000),
      },
      include: { asset: true },
    });
    await tx.mediaAsset.update({ where: { id: job.assetId }, data: { status: "PROCESSING" } });
    return job;
  });
}
export async function processNext(config: Config, deps: Dependencies) {
  const job = await claimJob(deps.db);
  if (!job) return false;
  const guard = {
    id: job.id,
    status: "RUNNING" as const,
    leaseId: job.leaseId,
    leaseUntil: { gt: new Date() },
  };
  const prefix = "processed/" + job.assetId + "/" + job.leaseId + "/";
  const uploaded: string[] = [];
  let dir: string | undefined;
  let code = "PROCESSING_FAILED";
  try {
    const local = path.join(root, ".local", "media");
    await mkdir(local, { recursive: true });
    dir = await mkdtemp(path.join(local, "job-"));
    const source = path.join(dir, "source.mp4"),
      output = path.join(dir, "output");
    code = "SOURCE_UNAVAILABLE";
    const body = await deps.storage.get(config.STORAGE_BUCKET, job.asset.storageKey);
    if (
      BigInt(body.length) !== job.asset.bytes ||
      createHash("sha256").update(body).digest("hex") !== job.asset.checksum
    )
      throw new Error();
    await writeFile(source, body);
    code = "PROCESSING_FAILED";
    const python =
      process.env.MEDIA_PYTHON ||
      path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    await execute(python, ["-m", "app.transcode", source, output], {
      cwd: path.join(root, "services", "media-engine"),
      timeout: 480000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    const manifest = manifestSchema.parse(
      JSON.parse(await readFile(path.join(output, "manifest.json"), "utf8")),
    );
    const names = [
      "master.m3u8",
      manifest.thumbnail,
      ...manifest.renditions.flatMap((r) => [r.playlist, ...r.segments]),
    ];
    if (new Set(names).size !== names.length) throw new Error();
    if ((await readdir(output)).length !== names.length + 1) throw new Error();
    let total = 0;
    for (const name of names) {
      const info = await stat(path.join(output, name));
      total += info.size;
      if (!info.isFile() || !info.size || total > 100 * 1024 * 1024) throw new Error();
    }
    code = "OUTPUT_UPLOAD_FAILED";
    for (const name of names) {
      // Check ownership before each write. The namespace is unique to this claim.
      if (
        !(await deps.db.processingJob.findFirst({
          where: { ...guard, leaseUntil: { gt: new Date() } },
        }))
      )
        throw new Error();
      const mime = name.endsWith(".m3u8")
        ? "application/vnd.apple.mpegurl"
        : name.endsWith(".ts")
          ? "video/mp2t"
          : "image/jpeg";
      const key = prefix + name;
      uploaded.push(key);
      await deps.storage.put(
        config.STORAGE_BUCKET,
        key,
        await readFile(path.join(output, name)),
        mime,
      );
    }
    code = "FINALIZE_FAILED";
    await deps.db.$transaction(async (tx) => {
      const result = await tx.processingJob.updateMany({
        where: { ...guard, leaseUntil: { gt: new Date() } },
        data: { status: "SUCCEEDED", leaseId: null, leaseUntil: null, lastErrorCode: null },
      });
      if (!result.count) throw new Error("Lost lease");
      await tx.rendition.createMany({
        data: manifest.renditions.map((r) => ({
          assetId: job.assetId,
          height: r.height,
          bitrateKbps: r.bitrateKbps,
          storageKey: prefix + r.playlist,
        })),
      });
      await tx.thumbnail.create({
        data: {
          assetId: job.assetId,
          offsetMs: manifest.offsetMs,
          storageKey: prefix + manifest.thumbnail,
        },
      });
      await tx.mediaAsset.update({
        where: { id: job.assetId },
        data: {
          status: "READY",
          durationMs: manifest.durationMs,
          masterKey: prefix + "master.m3u8",
        },
      });
    });
    console.log(JSON.stringify({ event: "media_job_succeeded", jobId: job.id }));
  } catch {
    // A successful final commit may have lost its response; never delete referenced outputs.
    const asset = await deps.db.mediaAsset
      .findUnique({ where: { id: job.assetId } })
      .catch(() => null);
    if (asset && asset.masterKey !== prefix + "master.m3u8") {
      for (const key of uploaded)
        await deps.storage.remove(config.STORAGE_BUCKET, key).catch(() => {});
      await deps.db.$transaction(async (tx) => {
        const result = await tx.processingJob.updateMany({
          where: { id: job.id, status: "RUNNING", leaseId: job.leaseId },
          data: { status: "FAILED", leaseId: null, leaseUntil: null, lastErrorCode: code },
        });
        if (result.count)
          await tx.mediaAsset.update({ where: { id: job.assetId }, data: { status: "FAILED" } });
      });
    }
    console.log(JSON.stringify({ event: "media_job_interrupted", jobId: job.id, code }));
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  return true;
}
