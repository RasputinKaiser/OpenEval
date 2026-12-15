"use client";
import { useEffect, useRef, useState } from "react";
import {
  allRoutes,
  coreRoutes,
  auditTargets,
  auditWidths,
  headingOverlap,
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
  const expected = new URL(path, window.location.href);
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
      if (frame.contentWindow?.location.pathname !== expected.pathname) return;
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
// A page-wide wrapper can own the reported overflow even when a single
// control is at fault. Follow the outer edge down to that control without
// entering intentional horizontal scrolling areas.
function overflowControl(root: HTMLElement) {
  const right = root.getBoundingClientRect().right;
  let current = root;
  while (current.children.length) {
    let farthest = right + 3;
    let child: HTMLElement | undefined;
    for (const item of current.children) {
      if (!(item instanceof root.ownerDocument.defaultView!.HTMLElement)) continue;
      const rect = item.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const edge = Math.max(rect.right, rect.left + item.scrollWidth);
      if (edge <= farthest) continue;
      const style = root.ownerDocument.defaultView!.getComputedStyle(item);
      if (style.overflowX !== "visible" && rect.right <= farthest) continue;
      child = item;
      farthest = edge;
    }
    if (!child) break;
    current = child;
  }
  return current;
}

// Preview is a fresh local rendering. Reuse the tested size and selector,
// never cache a screenshot or put page text in an exported report.
function LayoutPreview({row, large, close}: { row: AuditRow; large: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sample = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<Document>();
  const [index, select] = useState(0);
  const [message, setMessage] = useState("Loading the local page…");
  const issue = row.issues[index];

  useEffect(() => {
    const controller = new AbortController();
    const modal = dialog.current!;
    modal.showModal();
    navigate(sample.current!, row.path, controller.signal).then(async view => {
      if (large) view.documentElement.style.fontSize = "200%";
      await pause(160, controller.signal);
      setDoc(view);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Couldn’t load this page. Try the audit again.");
    });
    return () => controller.abort();
  }, [row, large]);

  useEffect(() => {
    if (!doc) return;
    const target = doc.querySelector<HTMLElement>(issue?.selector || "main");
    if (!target || !target.getClientRects().length) {
      setMessage("The layout has changed. Run the audit again.");
      return;
    }
    const focus = issue && issue.kind !== "overlap" ? overflowControl(target) : target;
    const other = issue?.other && doc.querySelector<HTMLElement>(issue.other);
    const section = doc.location.hash && doc.getElementById(doc.location.hash.slice(1));
    if (section && other && other.matches(".timeline-section-nav")) {
      section.scrollIntoView({block:"start", behavior:"instant"});
    } else {
      focus.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
    }
    const highlights = (other ? [focus, other] : [focus]).map(node => {
      const { outline, outlineOffset } = node.style;
      node.style.outline = "2px solid var(--color-warn)";
      node.style.outlineOffset = "-2px";
      return () => { Object.assign(node.style, { outline, outlineOffset }); };
    });
    setMessage(issue ? `Finding ${index+1} of ${row.issues.length} · ${issue.kind} · ${issue.px} px` : "Incomplete sample");
    return () => highlights.forEach(restore => restore());
  }, [doc, index, issue, row]);

  return <dialog ref={dialog} onClose={close} aria-labelledby="layout-preview-title"
    className="m-auto max-w-[96vw] max-h-[94dvh] rounded-xl border border-bd bg-bg text-fg backdrop:bg-black/70">
    <div className="flex flex-wrap items-center gap-2 p-3 text-sm">
      <div className="mr-auto min-w-0 [overflow-wrap:anywhere]">
        <h3 className="font-semibold" id="layout-preview-title">{row.path} · {row.width} px · {large ? "200%" : "100%"} text</h3>
        <p role="status" className="text-fg-muted">{message}</p>
      </div>
      {row.issues.length > 1 && <>
        <button className="analysis-control" disabled={!index} onClick={() => select(index-1)}>Previous</button>
        <button className="analysis-control" disabled={index === row.issues.length-1} onClick={() => select(index+1)}>Next</button>
      </>}
      <button className="analysis-control" onClick={() => dialog.current?.close()}>Close preview</button>
    </div>
    <div className="max-h-[72dvh] overflow-auto border-t border-bd">
      <iframe title="Layout preview" ref={sample} width={row.width} height={840}
        style={{maxWidth:"none"}} className="block border-0"/>
    </div>
  </dialog>;
}

async function inspect(
  frame: HTMLIFrameElement,
  path: string,
  width: number,
  signal: AbortSignal,
): Promise<AuditRow> {
  frame.width = String(width);
  const expected = new URL(path, window.location.href);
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
  if (expected.hash) {
    const section = doc.getElementById(expected.hash.slice(1));
    if (!section || !section.offsetHeight || win.location.hash !== expected.hash) {
      reason = "Section unavailable";
    } else {
      section.scrollIntoView({block:"start", behavior:"instant"});
      await pause(160, signal);
      const overlap = headingOverlap(doc, section);
      if (overlap) issues.set("section heading", overlap);
      sampleWindow();
    }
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
    if (win.location.pathname !== expected.pathname) throw Error("Page changed");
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
  if (win.location.pathname !== expected.pathname) reason = "Page changed";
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
  const [preview, setPreview] = useState<AuditRow>();
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => () => owner.current?.abort(), []);
  async function run(routes: string[]) {
    if (owner.current || !frame.current) return;
    const c = (owner.current = new AbortController()),
      el = frame.current;
    const targets = auditTargets(routes);
    const total = targets.length * auditWidths.length;
    setRunning(true);
    setRows([]);
    let n = 0;
    try {
      for (const path of targets) {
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
        1,280 px, including jumps to Quality and Sessions in Collection.
        Pages open locally and can refresh their caches. Reports contain only
        measurements and element locations.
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
              Check {coreRoutes.length} core pages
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
                {r.path} · {r.width} px · {r.issues.length} {r.issues.length === 1 ? "flag" : "flags"}{" "}
                {r.incomplete && "· " + r.reason}
              </summary>
              <button className="analysis-control mr-3" disabled={running} onClick={() => setPreview(r)}>
                Preview at {r.width} px
              </button>
              <a
                href={r.path}
                target="_blank"
                rel="noopener"
                className="underline"
              >
                Open page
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
      {preview && <LayoutPreview row={preview} large={large} close={() => setPreview(undefined)}/>}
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
