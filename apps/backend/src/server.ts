import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { createDependencies } from "./infrastructure.js";
const config = parseConfig(process.env);
const deps = createDependencies(config);
const server = createApp(config, deps).listen(config.API_PORT, process.env.API_BIND_HOST === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1", () =>
  console.log(JSON.stringify({ event: "listening", port: config.API_PORT })),
);
server.requestTimeout = 90000;
server.headersTimeout = 10000;
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const timeout = setTimeout(() => process.exit(1), 10000).unref();
  server.close(async () => {
    try {
      deps.redis.disconnect();
      deps.storage.destroy();
      await deps.db.$disconnect();
      clearTimeout(timeout);
      process.exit(0);
    } catch {
      process.exit(1);
    }
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
