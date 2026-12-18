import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const secret = z
  .string()
  .min(32)
  .refine((v) => !v.includes("REPLACE_ME"));
const schema = z.object({
  DATABASE_URL: z
    .string()
    .url()
    .refine((v) => v.startsWith("postgresql://") && !v.includes("REPLACE_ME")),
  REDIS_URL: z
    .string()
    .url()
    .refine((v) => /^rediss?:\/\//.test(v) && !v.includes("REPLACE_ME")),
  STORAGE_HOST: z.string().min(1).default("127.0.0.1"),
  STORAGE_PORT: z.coerce.number().int().min(1).max(65535).default(9218),
  STORAGE_ACCESS_KEY: z.string().min(3),
  STORAGE_SECRET_KEY: secret,
  STORAGE_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
    .default("streamsphere-private"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(5218),
  WEB_ORIGIN: z
    .string()
    .url()
    .refine((v) => new URL(v).origin === v)
    .default("http://localhost:3218"),
  JWT_SECRET: secret,
  ACCESS_TOKEN_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  SANDBOX_PAYMENTS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export type Config = z.output<typeof schema>;
export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success)
    throw new Error(
      "Invalid configuration: " + result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  return result.data;
}
