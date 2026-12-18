import { parseConfig } from "./config.js";
import { createDependencies } from "./infrastructure.js";
import { processNext } from "./queue.js";
const config = parseConfig(process.env);
const deps = createDependencies(config);
let stopped = false;
process.on("SIGINT", () => {
  stopped = true;
});
process.on("SIGTERM", () => {
  stopped = true;
});
console.log(JSON.stringify({ event: "media_worker_started" }));
try {
  while (!stopped) {
    try {
      if (await processNext(config, deps)) continue;
    } catch {
      console.error(JSON.stringify({ event: "media_worker_dependency_error" }));
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
} finally {
  deps.redis.disconnect();
  deps.storage.destroy();
  await deps.db.$disconnect();
}
