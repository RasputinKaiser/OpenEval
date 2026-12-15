import {memoryPressure} from "./reader-budget";
import os from "node:os";
import {storageCapacity} from "./storage-capacity";

export function resourceBudget(free=os.freemem(),total=os.totalmem(),load=os.loadavg()[0],cores=os.availableParallelism(),lowDisk=storageCapacity()?.low,processPressure=memoryPressure()) {
  const memory = processPressure || free < Math.min(total*0.035,512*1024**2);
  const busy = load > cores*1.5;
  return {memory,busy,lowDisk:!!lowDisk,autoMs:memory || busy || lowDisk ? 30000 : 10000,
    seekBatch:memory || busy ? 2 : 8, yieldMs:memory || busy ? 20 : 1};
}
