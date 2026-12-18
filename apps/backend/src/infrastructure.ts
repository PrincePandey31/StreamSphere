import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import {
  S3Client,
  HeadBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
  DeleteBucketPolicyCommand,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import type { Config } from "./config.js";
import { ApiError } from "./domain.js";
export function createDependencies(config: Config) {
  const db = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
  const redis = new Redis(config.REDIS_URL, {
    connectTimeout: 2000,
    commandTimeout: 2000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(100 * 2 ** Math.min(times, 5), 3000),
  });
  redis.on("error", () => {}); // readiness reports outages without logging connection details
  const s3 = new S3Client({
    endpoint: `http://${config.STORAGE_HOST}:${config.STORAGE_PORT}`,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.STORAGE_ACCESS_KEY,
      secretAccessKey: config.STORAGE_SECRET_KEY,
    },
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const storage = {
    async put(bucket: string, key: string, body: Buffer, contentType: string) {
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
    },
    async get(bucket: string, key: string) {
      const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(60000),
      });
      if (!result.Body || !result.ContentLength || result.ContentLength > 32 * 1024 * 1024)
        throw new Error("Invalid stored source");
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async remove(bucket: string, key: string) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(10000),
      });
    },
    async bucketExists(bucket: string) {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(5000),
        });
        return true;
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          (error.$metadata.httpStatusCode === 404 || error.name === "NotFound")
        )
          return false;
        throw error;
      }
    },
    async makeBucket(bucket: string) {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }), {
        abortSignal: AbortSignal.timeout(10000),
      });
    },
    async makePrivate(bucket: string) {
      try {
        await s3.send(new DeleteBucketPolicyCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(10000),
        });
      } catch (error) {
        if (!(error instanceof S3ServiceException && error.name === "NoSuchBucketPolicy"))
          throw error;
      }
    },
    destroy() {
      s3.destroy();
    },
  };
  return { db, redis, storage };
}
export type Dependencies = ReturnType<typeof createDependencies>;
export function deadline<T>(promise: Promise<T>, ms = 2500): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Dependency timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
export async function checkReady(deps: Dependencies, config: Config) {
  const checks = await Promise.allSettled([
    deadline(deps.db.$queryRaw`SELECT 1`),
    deadline(deps.redis.ping()).then((v) => {
      if (v !== "PONG") throw new Error();
    }),
    deadline(deps.storage.bucketExists(config.STORAGE_BUCKET)).then((v) => {
      if (!v) throw new Error();
    }),
  ]);
  const [database, redis, storage] = checks.map((v) => v.status === "fulfilled");
  return { database: !!database, redis: !!redis, storage: !!storage };
}
export async function enforceRateLimit(
  redis: Dependencies["redis"],
  key: string,
  limit: number,
  windowSeconds: number,
) {
  let count: number;
  try {
    count = Number(
      await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
        1,
        key,
        windowSeconds,
      ),
    );
  } catch {
    throw new ApiError(503, "RATE_LIMIT_UNAVAILABLE", "Authentication temporarily unavailable.");
  }
  if (count > limit) throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
}
