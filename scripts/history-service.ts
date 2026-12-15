import { startHistoryService } from "../lib/collection/history-service";
const stop = startHistoryService(true);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    stop();
    process.exit(0);
  });
