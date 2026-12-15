import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { browserList } from "../components/browser-list";

test("36 save controls share one validated snapshot, recover from invalid storage and release it on unmount", () => {
  const original = ["window", "localStorage"].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  const events = new EventTarget();
  let reads = 0,
    raw = '["first"]';
  const list = browserList(
    "saved",
    (x) => x as string[],
    "saved-change",
    (x) => new Set(x),
  );
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: events,
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem() {
          reads++;
          return raw;
        },
        setItem(_: string, x: string) {
          raw = x;
        },
      },
    });
    let notifications = 0;
    const stops = Array.from({ length: 36 }, () =>
      list.subscribe(() => notifications++),
    );
    assert.equal(reads, 1);
    assert(list.getSnapshot().index?.has("first"));
    list.write(["second"]);
    assert.equal(notifications, 36);
    assert.equal(reads, 2);
    const storage = (key: string | null) =>
      events.dispatchEvent(Object.assign(new Event("storage"), { key }));
    storage("unrelated");
    assert.equal(reads, 2);
    raw = "[";
    storage("saved");
    assert.equal(list.getSnapshot().error, true);
    assert.throws(() => list.read());
    raw = "[]";
    storage(null);
    assert.deepEqual(list.getSnapshot().rows, []);
    assert.equal(list.getSnapshot().error, false);
    stops.forEach((stop) => stop());
    const before = reads;
    storage("saved");
    assert.equal(reads, before);
    assert.equal(list.getSnapshot().ready, false);
  } finally {
    for (const [k, d] of original)
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
  }
});

test("retained searches run without a live database, keep independent cache entries and observe WAL updates", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oe-independent-"));
  const prev = process.env.OPENEVAL_DATA_ROOT;
  process.env.OPENEVAL_DATA_ROOT = root;
  try {
    const { retainedSources, miningFile } = await import("../lib/mining/store");
    assert.equal(path.relative(root, miningFile), "data/mining/events.db");
    const { retainedDB, writer } = await import("../lib/atlas/retained-index");
    const { createReader } = await import("../lib/atlas/query");
    const archive = retainedDB(),
      tail = retainedDB(retainedSources.tail.file);
    try {
      tail.exec("CREATE TABLE tails(rev TEXT)");
      const add = (n: number) => {
        const rev = "archive:ta_" + String(n).padStart(40, "0");
        writer(archive, rev).save([
          {
            at: 100,
            role: "user",
            turn: 1,
            text: "spot the river",
            automatic: false,
          },
        ]);
        archive.prepare("INSERT INTO coverage VALUES(?,1,0)").run(rev);
        archive
          .prepare(
            "INSERT INTO origins(rev,source,version) VALUES(?,'sample',1)",
          )
          .run(rev);
      };
      add(1);
      const read = createReader(),
        query = {
          view: "passages",
          feature: "river",
          corpus: "archive",
        } as const;
      const {maintainFilters}=await import("../lib/atlas/prefilter");
      const {passageIndex}=await import("../lib/atlas/passage-index");
      const {primeLocations}=await import("../lib/atlas/archive-warmup");
      const {retainedReader}=await import("../lib/atlas/corpus");
      maintainFilters(archive);
      passageIndex(archive,10);
      const state=retainedReader("archive");
      const {archiveCatalogue}=await import("../lib/atlas/archive-catalogue");
      const saveCatalogue=archiveCatalogue(state);
      primeLocations(state);
      saveCatalogue?.();
      state.locations.clear();
      state.index.clear();
      archiveCatalogue(state);
      assert.equal(state.index.scopes.size,1);
      assert.equal(state.locations.size,1);
      const first = await read(query);
      assert.equal(first.passages?.total, 1);
      assert.equal(first.sessions, 1);
      const {archiveResults}=await import("../lib/atlas/archive-results");
      const saved=archiveResults(archive.name,query);
      assert.equal(saved?.read()?.passages?.total,1);
      assert.equal(archiveResults(archive.name,{...query,role:"assistant"})?.read(),undefined);
      const second = await read({ ...query, corpus: "tail" });
      assert.equal(second.passages?.total, 0);
      assert.strictEqual(await read(query), first);
      add(2);
      assert.equal(saved?.read(),undefined);
      const changed=retainedReader("archive");
      archiveCatalogue(changed);
      assert.equal(changed.locations.size,0,"WAL updates must invalidate the persisted catalogue");
      assert.equal((await read(query)).passages?.total, 2);
      assert.strictEqual(await read({ ...query, corpus: "tail" }), second);
      assert.equal(fs.existsSync(miningFile), false);
    } finally {
      archive.close();
      tail.close();
    }
  } finally {
    if (prev === undefined) delete process.env.OPENEVAL_DATA_ROOT;
    else process.env.OPENEVAL_DATA_ROOT = prev;
    fs.rmSync(root, { recursive: true });
  }
});

test("bundled sync worker loads under a normal Node entrypoint without launching the archive CLI", () => {
  const bundle = buildSync({
    entryPoints: ["lib/atlas/sync.ts"],
    platform: "node",
    target: "node20",
    format: "cjs",
    bundle: true,
    packages: "external",
    write: false,
  });
  const run = spawnSync(process.execPath, ["-"], {
    encoding: "utf8",
    input: bundle.outputFiles[0].text + "\nconsole.log(typeof module.exports.syncLedger)",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "function");
});
