import type { Config } from "../src/config.js";
import type { Dependencies } from "../src/infrastructure.js";
export const config: Config = {
  DATABASE_URL: "postgresql://streamsphere:test@127.0.0.1:55418/streamsphere_test",
  REDIS_URL: "redis://127.0.0.1:56318",
  STORAGE_HOST: "127.0.0.1",
  STORAGE_PORT: 9218,
  STORAGE_ACCESS_KEY: "streamsphere",
  STORAGE_SECRET_KEY: "m".repeat(48),
  STORAGE_BUCKET: "streamsphere-private",
  API_PORT: 5218,
  WEB_ORIGIN: "http://localhost:3218",
  JWT_SECRET: "j".repeat(64),
  ACCESS_TOKEN_SECONDS: 300,
  REFRESH_TOKEN_DAYS: 7,
  COOKIE_SECURE: false,
  SANDBOX_PAYMENTS_ENABLED: true,
};
export function fakeDependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    db: { $queryRaw: async () => [{ one: 1 }] } as unknown as Dependencies["db"],
    redis: { eval: async () => 1, ping: async () => "PONG" } as unknown as Dependencies["redis"],
    storage: { bucketExists: async () => true } as unknown as Dependencies["storage"],
    ...overrides,
  };
}
