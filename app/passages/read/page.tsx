"use client";
import {
  retainedLocation,
  transcriptHref,
  retainedPageSize,
} from "@/lib/transcript-location";
import { useEffect, useState } from "react";
import type { retainedTurn } from "@/lib/atlas/retained-read";
import { ResearchSave } from "@/components/ResearchSave";
import MessageBody from "@/components/MessageBody";
import { fmtBytes } from "@/lib/format";
import s from "../page.module.css";
type Detail = NonNullable<ReturnType<typeof retainedTurn>>;
export default function Reader() {
  const [q, set] = useState(""),
    [data, load] = useState<Detail | null>(),
    [attempt, retry] = useState(0);
  useEffect(() => {
    const sync = () => {
      load(undefined);
      set(location.hash.slice(1));
      window.scrollTo(0, 0);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    const parsed = retainedLocation.safeParse(
      Object.fromEntries(new URLSearchParams(q)),
    );
    if (!parsed.success) {
      load(null);
      return;
    }
    const ctrl = new AbortController();
    fetch("/api/atlas/retained", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((x) => {
        if (!ctrl.signal.aborted) load(x);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) load(null);
      });
    return () => ctrl.abort();
  }, [q, attempt]);
  const rev = Object.fromEntries(new URLSearchParams(q)).rev || "";
  const link = (turn: number, offset = 0) =>
    transcriptHref({ kind: "retained", rev, turn, offset });
  const kind = rev.startsWith("tail:") ? "tail" : "archive";
  return (
    <main className={s.reader}>
      <nav className={s.links}>
        <a href={"/passages#corpus=" + kind}>Deep search</a>
        <a href="/collection/reading#research">Reading library</a>
      </nav>
      {data ? (
        <>
          <header>
            <small>
              {data.source} ·{" "}
              {kind === "tail"
                ? "Verified prefix"
                : "Archive revision " + data.version}
            </small>
            <h1>
              {data.role === "user" ? "You" : "Assistant"} · Turn{" "}
              {data.turn.toLocaleString()}
            </h1>
            <div className={s.links}>
              <time>
                {data.at ? new Date(data.at).toLocaleString() : "Time unknown"}
              </time>
              <ResearchSave
                href={"/passages/read#" + q}
                title={
                  data.source +
                  " · " +
                  rev.slice(0, 18) +
                  " · Turn " +
                  data.turn
                }
              />
            </div>
            <details>
              <summary>Evidence details</summary>
              <p>
                {kind === "tail" ? "Last indexed" : "Captured"}{" "}
                {new Date(data.stamp).toLocaleString()} · {fmtBytes(data.bytes)}
              </p>
              <p>{rev}</p>
              <p>SHA-256 · {data.digest}</p>
              <p>
                Indexed dialogue excludes tools, inherited turns and private
                reasoning. Some messages may be abbreviated.
              </p>
            </details>
          </header>
          <article>
            <MessageBody text={data.text} />
          </article>
          <nav className={s.links} aria-label="Dialogue navigation">
            {data.start > 0 ? (
              <a href={link(data.turn, data.start - retainedPageSize)}>
                ← Earlier text
              </a>
            ) : (
              data.prev && <a href={link(data.prev)}>← Turn {data.prev}</a>
            )}
            {data.length > retainedPageSize && (
              <span>
                Part {1 + data.start / retainedPageSize} of{" "}
                {Math.ceil(data.length / retainedPageSize)}
              </span>
            )}
            {data.start + retainedPageSize < data.length ? (
              <a href={link(data.turn, data.start + retainedPageSize)}>
                Continue text →
              </a>
            ) : (
              data.next && <a href={link(data.next)}>Turn {data.next} →</a>
            )}
          </nav>
        </>
      ) : !q || data === null ? (
        <p role="alert">
          This indexed turn is unavailable.{" "}
          {q && <button onClick={() => retry((x) => x + 1)}>Retry</button>}
        </p>
      ) : (
        <p role="status">Opening the indexed turn…</p>
      )}
    </main>
  );
}
