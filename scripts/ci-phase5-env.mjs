// Only for a clean CI checkout; never overwrite an existing .env.
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const secret = () => randomBytes(24).toString("hex");
const db=secret(), redis=secret();
const values={POSTGRES_USER:"streamsphere",POSTGRES_DB:"streamsphere",POSTGRES_PASSWORD:db,
 DATABASE_URL:"postgresql://streamsphere:"+db+"@127.0.0.1:55418/streamsphere?schema=public",
 REDIS_PASSWORD:redis,REDIS_URL:"redis://:"+redis+"@127.0.0.1:56318",
 STORAGE_ACCESS_KEY:"streamsphere",STORAGE_SECRET_KEY:secret(),STORAGE_BUCKET:"streamsphere-private",
 STORAGE_HOST:"127.0.0.1",STORAGE_PORT:"9218",API_PORT:"5218",MEDIA_ENGINE_PORT:"8218",
 WEB_ORIGIN:"http://localhost:3218",JWT_SECRET:secret(),DEMO_PASSWORD:secret(),
 COOKIE_SECURE:"false",SANDBOX_PAYMENTS_ENABLED:"true"};
writeFileSync(".env",Object.entries(values).map(([k,v])=>k+"="+v).join("\n")+"\n",{flag:"wx",mode:0o600});
