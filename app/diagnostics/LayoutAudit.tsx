"use client";
import { useEffect, useRef, useState } from "react";
import {
  allRoutes,
  coreRoutes,
  auditWidths,
  measureLayout,
  type AuditRow,
  type Finding,
} from "@/lib/layout-audit";
import { ScanLine, Download, Square } from "lucide-react";

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      window.clearTimeout(id);
      reject(signal.reason);
    };
    const id = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}
async function navigate(
  frame: HTMLIFrameElement,
  path: string,
  signal: AbortSignal,
) {
  await new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cleanup = () => {
      frame.onload = null;
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(Error("Navigation interrupted"));
    };
    const timer = window.setTimeout(abort, 30000);
    signal.addEventListener("abort", abort, { once: true });
    frame.onload = () => {
      if (frame.contentWindow?.location.pathname !== path) return;
      cleanup();
      resolve();
    };
    frame.src = path;
  });
  const doc = frame.contentDocument!;
  await Promise.race([doc.fonts.ready, pause(3000, signal)]);
  for (let n = 0; n < 35; n++) {
    signal.throwIfAborted();
    if (
      doc.querySelector("main h1") &&
      !doc.querySelector('main [aria-busy="true"]')
    )
      break;
    await pause(120, signal);
  }
  await pause(250, signal);
  return doc;
}
async function inspect(
  frame: HTMLIFrameElement,
  path: string,
  width: number,
  signal: AbortSignal,
): Promise<AuditRow> {
  frame.width = String(width);
  const doc = frame.contentDocument!,
    win = doc.defaultView!;
  const issues = new Map<string, Finding>();
  let examined = 0,
    incomplete = false;
  let reason = "";
  win.scrollTo(0, 0);
  await pause(140, signal);
  // Include the lower report and virtualized session rows. Measure after
  // scrolling so content-visibility placeholders do not count as collisions.
  const points = [0, 0.5, 1];
  const inner = Array.from(
    doc.querySelectorAll<HTMLElement>("main,main div,main section"),
  )
    .filter(
      (el) =>
        el.clientHeight > 200 &&
        el.scrollHeight > el.clientHeight + 20 &&
        ["auto", "scroll"].includes(win.getComputedStyle(el).overflowY),
    )
    .slice(0, 3);
  function sampleWindow() {
    const sample = measureLayout(doc, width);
    examined += sample.examined;
    incomplete ||= sample.incomplete;
    for (const f of sample.issues)
      issues.set(f.kind + f.selector + (f.other ?? ""), f);
  }
  for (const fraction of points) {
    win.scrollTo({
      top:
        fraction *
        Math.max(0, doc.documentElement.scrollHeight - win.innerHeight),
      behavior: "instant",
    });
    for (const el of inner)
      el.scrollTop = fraction * (el.scrollHeight - el.clientHeight);
    await pause(150, signal);
    if (win.location.pathname !== path) throw Error("Page changed");
    if (
      fraction === 1 &&
      doc.documentElement.scrollHeight > win.innerHeight + 3 &&
      win.scrollY < 1
    ) {
      // A deferred chart can grow between choosing the target and measuring it.
      win.scrollTo({
        top: doc.documentElement.scrollHeight,
        behavior: "instant",
      });
      await pause(150, signal);
      if (
        doc.documentElement.scrollHeight > win.innerHeight + 3 &&
        win.scrollY < 1
      )
        reason = "Scroll unavailable";
    }
    sampleWindow();
  }
  for (const el of inner) {
    if (!el.isConnected) continue;
    win.scrollTo({
      top: win.scrollY + el.getBoundingClientRect().top - 80,
      behavior: "instant",
    });
    el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2);
    await pause(180, signal);
    sampleWindow();
  }
  if (win.location.pathname !== path) reason = "Page changed";
  if (incomplete) reason = "Sample limit";
  else if (!examined || !doc.querySelector("main h1"))
    reason = "Missing content";
  else if (win.innerWidth !== width) reason = "Viewport changed";
  else if (doc.querySelector('main [aria-busy="true"]'))
    reason = "Still loading";
  return {
    path,
    width,
    examined,
    reason: reason || undefined,
    incomplete: !!reason,
    issues: [...issues.values()],
  };
}
export default function LayoutAudit() {
  const owner = useRef<AbortController | null>(null);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [large, setLarge] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => () => owner.current?.abort(), []);
  async function run(routes: string[]) {
    if (owner.current || !frame.current) return;
    const c = (owner.current = new AbortController()),
      el = frame.current;
    const total = routes.length * auditWidths.length;
    setRunning(true);
    setRows([]);
    let n = 0;
    try {
      for (const path of routes) {
        el.width = String(auditWidths[0]);
        setStatus("Loading " + path);
        try {
          const doc = await navigate(el, path, c.signal);
          if (large) doc.documentElement.style.fontSize = "200%";
          for (const width of auditWidths) {
            setStatus(
              n + 1 + " of " + total + " · " + path + " · " + width + " px",
            );
            const row = await inspect(el, path, width, c.signal);
            c.signal.throwIfAborted();
            setRows((prev) => [...prev, row]);
            n++;
          }
        } catch {
          c.signal.throwIfAborted();
          const missing = auditWidths.slice(n % auditWidths.length);
          setRows((prev) => [
            ...prev,
            ...missing.map((width) => ({
              path,
              width,
              issues: [],
              examined: 0,
              incomplete: true,
              reason: "Navigation or measurement failed",
            })),
          ]);
          n += missing.length;
        }
      }
      setStatus("Finished · " + total + " samples");
    } catch {
      setStatus("Stopped · " + n + " of " + total + " samples");
    } finally {
      el.onload = null;
      el.src = "about:blank";
      owner.current = null;
      setRunning(false);
    }
  }
  const review = rows.filter((r) => r.issues.length || r.incomplete);
  function download() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            schema: "openeval.layout.v1",
            textScale: large ? 2 : 1,
            status,
            rows,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "openeval-layout.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="card p-5 space-y-3">
      <h2 className="font-semibold flex items-center gap-2">
        <ScanLine size={18} />
        Layout audit
      </h2>
      <p className="text-sm text-fg-muted max-w-prose">
        Check for overlapping panels and clipped labels at 360, 820, 1,024 and
        1,280 px. Pages open locally one at a time and can refresh their usual
        caches. Reports contain geometry and element locations only.
      </p>
      <div className="flex flex-wrap gap-2 items-center">
        {running ? (
          <button
            className="analysis-control"
            onClick={() => owner.current?.abort()}
          >
            <Square size={14} /> Stop audit
          </button>
        ) : (
          <>
            <button
              className="analysis-control"
              onClick={() => run(coreRoutes)}
            >
              Check 6 core pages
            </button>
            <button className="analysis-control" onClick={() => run(allRoutes)}>
              Check all {allRoutes.length} pages
            </button>
            <label className="inline-flex gap-2 items-center text-sm min-h-11">
              <input
                type="checkbox"
                checked={large}
                disabled={!!rows.length}
                onChange={(e) => setLarge(e.target.checked)}
              />
              Double root text size
            </label>
            {rows.length > 0 && (
              <>
                <button className="analysis-control" onClick={download}>
                  <Download size={15} />
                  Save JSON
                </button>
                <button
                  className="analysis-control"
                  onClick={() => {
                    setRows([]);
                    setStatus("");
                  }}
                >
                  Clear results
                </button>
              </>
            )}
          </>
        )}
      </div>
      <p role="status" className="text-sm tabular-nums">
        {status}
        {rows.length > 0 &&
          " · " +
            review.length +
            " need review · " +
            rows.filter((r) => r.incomplete).length +
            " incomplete"}
      </p>
      {!!review.length && (
        <div className="max-h-80 overflow-auto divide-y divide-bd text-sm">
          {review.map((r) => (
            <details key={r.path + r.width} className="py-2">
              <summary className="cursor-pointer">
                {r.path} · {r.width} px · {r.issues.length} flags{" "}
                {r.incomplete && "· " + r.reason}
              </summary>
              <a
                href={r.path}
                target="_blank"
                rel="noopener"
                className="underline"
              >
                Inspect page
              </a>
              {r.issues.map((issue, i) => (
                <p key={i} className="my-2 break-all">
                  {issue.kind} · {issue.px} px{" "}
                  <code className="block text-xs">{issue.selector}</code>
                  {issue.other && (
                    <code className="block text-xs">{issue.other}</code>
                  )}
                </p>
              ))}
            </details>
          ))}
        </div>
      )}
      <p className="text-xs text-fg-muted">
        Samples the top, middle and end of each page. Flags need visual review.
        A missed page or loading state counts as incomplete.
      </p>
      <iframe
        ref={frame}
        aria-hidden="true"
        title="Local layout sample"
        tabIndex={-1}
        height="840"
        className="fixed top-0 pointer-events-none border-0 opacity-0"
        inert
        style={{
          left: 0,
          maxWidth: "none",
          transform: "scale(.05)",
          transformOrigin: "top left",
        }}
      />
    </section>
  );
}
