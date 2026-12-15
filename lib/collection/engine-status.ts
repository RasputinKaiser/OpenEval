import {readerUsage} from "../reader-budget";
import fs from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { ROOT } from "../config";
import { storageCapacity } from "../storage-capacity";
import {
  miningFile,
  retainedSources,
  type RetainedKind,
} from "../mining/store";

type Counters = {
  reads: number;
  served: number;
  joined: number;
  started: number;
  completed: number;
  failed: number;
  lastMs?: number;
  lastAt?: number;
  reuse?: {
    rollupHits?:number;
    fileHits: number;
    fileReads: number;
    fileWrites: number;
    reused: number;
    rebuilt: number;
    restoredRows: number;
    written: number;
  };
};
const host = globalThis as typeof globalThis & {
  oeServiceState?:{phase:string;startedAt:number;completedAt:number;cycles:number;failures:number};
  oeRefreshMetrics?: Record<string, Counters>;
};
export function serviceState(){
  return host.oeServiceState??={phase:"off",startedAt:0,completedAt:0,cycles:0,failures:0};
}
export function counters(name: string) {
  const all = (host.oeRefreshMetrics ??= {});
  return (all[name] ??= {
    reads: 0,
    served: 0,
    joined: 0,
    started: 0,
    completed: 0,
    failed: 0,
  });
}
export function coverage() {
  let db: Database.Database | undefined;
  try {
    db = new Database(miningFile, {
      readonly: true,
      fileMustExist: true,
      timeout: 500,
    });
    db.pragma("query_only=ON");
    db.prepare("ATTACH DATABASE ? AS d").run(miningFile + ".depth");
    return db
      .prepare(
        `SELECT source,count(*) AS tracks,count(c.rev) AS covered,sum(c.n) AS turns,sum(c.short) AS abbreviated,
 sum((SELECT count(*) FROM d.chunks ch WHERE ch.rev=t.revision)) AS chunks,
 sum((SELECT count(*) FROM d.word_blocks w WHERE w.rev=t.revision)) AS embedded,
 sum((SELECT sum(length(w.vectors)) FROM d.word_blocks w WHERE w.rev=t.revision))/308 AS spans
 FROM tracks t LEFT JOIN d.coverage c ON t.revision=c.rev WHERE source!='ncode' GROUP BY source ORDER BY turns DESC`,
      )
      .all() as {
      source: string;
      tracks: number;
      covered: number;
      turns: number | null;
      abbreviated: number | null;
      chunks: number;
      embedded: number;
      spans: number | null;
    }[];
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
async function bytes(dir: string) {
  const root = path.join(ROOT, "data", dir);
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const files=entries.filter(item=>item.isFile()&&item.name!==".key");
    let next=0;
    async function scan(){
      let total=0;
      while(next<files.length){
        const file=files[next++];
        try{total+=(await fs.lstat(path.join(root,file.name))).size;}
        catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
      }
      return total;
    }
    return (await Promise.all(Array.from({length:4},scan))).reduce((sum,n)=>sum+n,0);
  } catch {
    return null;
  }
}
function retainedStats(kind: RetainedKind) {
  let db: Database.Database | undefined;
  try {
    const { file, from } = retainedSources[kind];
    db = new Database(file, {
      readonly: true,
      fileMustExist: true,
      timeout: 200,
    });
    return db
      .prepare(
        "SELECT count(*) records,sum(c.n) turns,sum(c.short) abbreviated,sum(o.bytes) bytes FROM " +
          from +
          " JOIN coverage c ON c.rev=o.rev",
      )
      .get() as {
      records: number;
      turns: number | null;
      abbreviated: number | null;
      bytes: number | null;
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
export async function engineStatus() {
  const [mining, checkpoints, views] = await Promise.all(
    ["mining", "parser-checkpoints", "telemetry-views"].map(bytes),
  );
  return {
    service:serviceState(),
    archive: retainedStats("archive"),
    tails: retainedStats("tail"),
    collection: counters("collection"),
    telemetry: counters("telemetry"),
    readers:{...readerUsage(),serverHeap:process.memoryUsage().heapUsed},
    rss: process.memoryUsage.rss(),
    capacity: storageCapacity(),
    mining,
    checkpoints,
    views,
    coverage: coverage(),
    at: Date.now(),
  };
}
