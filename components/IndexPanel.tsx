"use client";
import { useEffect, useState } from "react";
import type { engineStatus } from "@/lib/collection/engine-status";
import { fmtBytes } from "@/lib/format";
import { identityColor } from "@/lib/identity-color";
import s from "./index-panel.module.css";
type Snapshot = Awaited<ReturnType<typeof engineStatus>>;
const size = (b: number | null) => (b == null ? "Unavailable" : fmtBytes(b));
const count = (n: number | null) => n?.toLocaleString() ?? "—";
export default function IndexPanel() {
  const [data, set] = useState<Snapshot>(),
    [attempt, refresh] = useState(0),
    [error, fail] = useState(false),
    [busy, spin] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    spin(true);
    fail(false);
    fetch("/api/diagnostics?engine=1", { signal: c.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((x) => {
        if (!c.signal.aborted) set(x);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      })
      .finally(() => {
        if (!c.signal.aborted) spin(false);
      });
    return () => c.abort();
  }, [attempt]);
  return (
    <section className={s.panel}>
      <header>
        <h2>History engine</h2>
        <button disabled={busy} onClick={() => refresh((n) => n + 1)}>
          {busy ? "Checking…" : "Update sample"}
        </button>
      </header>
      {error && <p role="alert">Latest sample unavailable.</p>}
      {data && (
        <>
          <p>
            Background history · {data.service.phase} · {data.service.cycles} completed refreshes
            {data.service.completedAt>0 && <> · Last updated {new Date(data.service.completedAt).toLocaleTimeString()}</>}
            {data.service.failures>0 && <> · {data.service.failures} failed attempts</>}
          </p>
          <p>
            Server process · {size(data.rss)} resident ·{" "}
            {new Date(data.at).toLocaleTimeString()}
          </p>
          <details>
            <summary className="cursor-pointer py-2">Memory by reader · {data.readers.atlas?.constrained?"Reduced cache budget":"Standard cache budget"}</summary>
            <p>Server heap {size(data.readers.serverHeap)} · Telemetry heap {data.readers.telemetry==null?"idle":size(data.readers.telemetry)}</p>
            {data.readers.atlas ? <>
              <p>History heap {size(data.readers.atlas.heap)} · Array buffers {size(data.readers.atlas.buffers)} · Encoder {data.readers.atlas.warm?"loaded":"idle"}</p>
              <p>Vector indexes · Live {size(data.readers.atlas.live)} · Archive {size(data.readers.atlas.archive)} · Growing {size(data.readers.atlas.tail)}</p>
              <p>Text filters {size(data.readers.atlas.filters)} · Cached answers {size(data.readers.atlas.answers)} serialized · Last lookup {data.readers.atlas.elapsed} ms</p>
              {data.readers.atlas.rankRestores!=null&&<p>Persistent rankings · {count(data.readers.atlas.rankRestores)} restored · {count(data.readers.atlas.rankWrites??0)} saved this worker</p>}
              {data.readers.atlas.reused!=null&&<p>Last project snapshot · {count(data.readers.atlas.reused)} chunks reused · {count(data.readers.atlas.rebuilt??0)} decoded</p>}
            </>:<p>History reader idle</p>}
            <p>Latest worker samples. Cache sizes overlap with heap and buffer usage. Resident memory includes the whole server process.</p>
          </details>
          <div className={s.pair}>
            {(["collection", "telemetry"] as const).map((k) => {
              const r = data[k],
                ratio = r.reads ? r.served / r.reads : null;
              return (
                <div key={k}>
                  <h3>{k === "collection" ? "Collection" : "Telemetry"}</h3>
                  <strong>
                    {ratio == null
                      ? "No reads"
                      : Math.round(ratio * 100) + "% served immediately"}
                  </strong>
                  <div className={s.meter}>
                    {ratio != null && (
                      <i style={{ width: ratio * 100 + "%" }} />
                    )}
                  </div>
                  <p>
                    {r.served} saved or resident responses / {r.reads} requests
                    · {r.joined} joined refreshes
                  </p>
                  <p>
                    {r.lastMs == null
                      ? "Awaiting a completed refresh"
                      : count(r.lastMs) + " ms last refresh"}{" "}
                    · {r.failed} failed
                  </p>
                  {r.reuse && (
                    <p>
                      {count(r.reuse.restoredRows)} summaries restored ·{" "}
                      {r.reuse.reused} sources reused · {r.reuse.rebuilt}{" "}
                      scanned · {count(r.reuse.fileHits)} files reused ·{" "}
                      {count(r.reuse.fileReads)} file lookups
                      {r.reuse.rollupHits!=null && <> · {r.reuse.rollupHits}/32 rollup groups reused</>}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <h3>Transcript coverage</h3>
          <p>
            Current nonlegacy revisions in the mining index. One turn can span
            several vector passages.
          </p>
          {data.coverage?.length ? (
            <div className={s.wrap}>
              <table>
                <thead>
                  <tr>
                    {[
                      "Harness",
                      "Chats covered",
                      "Dialogue turns",
                      "Abbreviated",
                      "Vector blocks",
                      "Passages",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.coverage.map((x) => (
                    <tr key={x.source}>
                      <th>
                        <a
                          href={
                            "/passages#source=" + encodeURIComponent(x.source)
                          }
                        >
                          {x.source}
                        </a>
                        <div className={s.meter}>
                          <i
                            style={{
                              width: (x.covered / x.tracks) * 100 + "%",
                              background: identityColor(x.source),
                            }}
                          />
                        </div>
                      </th>
                      <td>
                        {count(x.covered)} / {count(x.tracks)}
                      </td>
                      <td>{count(x.turns)}</td>
                      <td>{count(x.abbreviated)}</td>
                      <td>
                        {count(x.embedded)} / {count(x.chunks)}
                      </td>
                      <td>{count(x.spans)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              Coverage unavailable. Run the local mining pass to populate the
              index.
            </p>
          )}
          <h3>Additional indexes</h3>
          {(["archive", "tails"] as const).map((kind) => {
            const info = data[kind];
            return (
              <p key={kind}>
                <a
                  href={
                    "/passages#corpus=" +
                    (kind === "tails" ? "tail" : "archive")
                  }
                >
                  {kind === "tails" ? "Growing logs" : "Archive"} ↗
                </a>
                {" · "}
                {info
                  ? count(info.records) +
                    " records · " +
                    count(info.turns) +
                    " dialogue turns · " +
                    size(info.bytes) +
                    " of indexed input"
                  : "Not indexed"}
              </p>
            );
          })}
          <p>
            These sources may overlap the session index. Their counts are kept
            separate.
          </p>
          <h3>Storage</h3>
          <p>
            Mining files {size(data.mining)} · Checkpoints{" "}
            {size(data.checkpoints)} · Telemetry views {size(data.views)}
          </p>
          <p>
            Regenerable checkpoints and views total{" "}
            {data.views == null || data.checkpoints == null
              ? "unknown"
              : size(data.views + data.checkpoints)}{" "}
            in logical bytes. Actual disk recovery depends on the filesystem.
          </p>
          {data.capacity && (
            <p>
              {size(data.capacity.availableBytes)} available ·{" "}
              {size(data.capacity.reserveBytes)} reserve{" "}
              {data.capacity.low && " · Indexing paused"}
            </p>
          )}
        </>
      )}
    </section>
  );
}
