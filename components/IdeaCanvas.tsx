import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  X,
  GitBranch,
  FileText,
} from "lucide-react";
import { historyPreview } from "@/lib/collection/history-preview";
import { identityColor } from "@/lib/identity-color";
import type { AtlasReport } from "@/lib/atlas/query";
import s from "./idea-canvas.module.css";

type Idea = NonNullable<AtlasReport["discovery"]>["finds"][number];
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const ink = (source: string) =>
  ({ "--source": identityColor(source) }) as CSSProperties;

export default function IdeaCanvas({
  idea,
  redact,
  close,
}: {
  idea: Idea;
  redact: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nodes = idea.continuity;
  const [pos, select] = useState(() =>
    Math.max(
      0,
      nodes.findIndex((n) => n.id === idea.id),
    ),
  );
  const item = nodes[pos],
    preview = historyPreview(item, redact);
  const reply =
    item.reply && historyPreview({ ...item, text: item.reply.text }, redact);
  const previous = nodes[pos - 1];
  const sources = [...new Set(nodes.map((n) => n.source))];
  const distance = Math.floor(
    (nodes[nodes.length - 1].at - nodes[0].at) / 86400000,
  );
  const shared = previous
    ? item.shared.filter(
        (word) =>
          preview.full.toLowerCase().includes(word) &&
          historyPreview(previous, redact).full.toLowerCase().includes(word),
      )
    : [];
  const choose = (i: number) =>
    select(Math.max(0, Math.min(nodes.length - 1, i)));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={s.canvas}
      aria-labelledby="idea-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          choose(pos + (e.key === "ArrowRight" ? 1 : -1));
        }
      }}
    >
      <div className={s.paper}>
        <header>
          <div>
            <h2 id="idea-title">
              {nodes.length > 1
                ? "Related conversations"
                : "Conversation evidence"}
            </h2>
            <p>
              {nodes.length} {nodes.length === 1 ? "request" : "requests"} ·{" "}
              {sources.length} {sources.length === 1 ? "harness" : "harnesses"}
              {distance > 0 ? " · " + distance + " days apart" : ""}
            </p>
          </div>
          <button aria-label="Close investigation" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {nodes.length > 1 && (
          <div className={s.lanes} aria-label="Conversation sequence">
            <svg
              viewBox={"0 0 1000 " + sources.length * 52}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {sources.map((name, i) => (
                <path
                  key={name}
                  d={"M0 " + (26 + 52 * i) + "H1000"}
                  stroke="var(--color-bd)"
                  strokeDasharray="3 5"
                />
              ))}
              {nodes.slice(1).map((node, i) => {
                const x = ((i + 0.5) * 1000) / nodes.length,
                  dx = 1000 / nodes.length;
                const y = 26 + 52 * sources.indexOf(nodes[i].source),
                  end = 26 + 52 * sources.indexOf(node.source);
                return (
                  <path
                    key={node.id}
                    d={`M${x} ${y} C${x + dx * 0.48} ${y} ${x + dx * 0.52} ${end} ${x + dx} ${end}`}
                    fill="none"
                    stroke={identityColor(node.source)}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>
            {sources.map((source, i) => (
              <span
                className={s.source}
                key={source}
                style={{ ...ink(source), gridRow: i + 1 }}
                title={source}
              >
                {source}
              </span>
            ))}
            {nodes.map((node, i) => (
              <button
                key={node.id}
                aria-pressed={pos === i}
                title={date.format(node.at) + " · " + node.source}
                aria-label={
                  "Request " +
                  (i + 1) +
                  " · " +
                  node.source +
                  " · " +
                  date.format(node.at)
                }
                style={{
                  ...ink(node.source),
                  gridColumn: i + 2,
                  gridRow: sources.indexOf(node.source) + 1,
                }}
                onClick={() => choose(i)}
              >
                {i + 1}
              </button>
            ))}
          </div>
        )}
        <div className={s.body} style={ink(item.source)} aria-live="polite">
          <div className={s.step}>
            <strong>
              {date.format(item.at)} · {item.source}
            </strong>
            {nodes.length > 1 && (
              <div>
                <button
                  disabled={!pos}
                  aria-label="Earlier request"
                  onClick={() => choose(pos - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                {pos + 1} / {nodes.length}
                <button
                  disabled={pos === nodes.length - 1}
                  aria-label="Later request"
                  onClick={() => choose(pos + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
          {previous && (
            <p className={s.match}>
              Possible connection ·{" "}
              {shared.length
                ? "Shared words include " + shared.join(", ")
                : "Similar indexed prompts"}{" "}
              · {Math.floor((item.at - previous.at) / 86400000)} days later
            </p>
          )}
          <div className={s.columns}>
            <section>
              <h3>{preview.project || "Your request"}</h3>
              <p dir="auto">{preview.full}</p>
              <a href={item.href} target="_blank" rel="noreferrer">
                Read original turn <ArrowUpRight size={15} />
              </a>
              {item.group && (
                <a href={"/atlas#biography/" + item.group}>
                  <GitBranch size={15} />
                  Project biography
                </a>
              )}
            </section>
            <section>
              <h3>Recorded evidence</h3>
              {item.actions?.map((a) => (
                <a key={a.href} href={a.href} target="_blank" rel="noreferrer">
                  {a.event}
                  {a.issue ? " · " + a.issue : ""} <ArrowUpRight size={14} />
                </a>
              ))}
              {item.files?.map((file) => (
                <a
                  key={file}
                  href={
                    "/passages#" +
                    new URLSearchParams({ q: file, mode: "literal" })
                  }
                >
                  <FileText size={14} />
                  Find mentions of {file}
                </a>
              ))}
              {reply?.excerpt && item.reply && (
                <>
                  <h4>{item.reply.stage || "Next indexed reply"}</h4>
                  <p dir="auto">{reply.excerpt}</p>
                  <a href={item.reply.href} target="_blank" rel="noreferrer">
                    Read reply <ArrowUpRight size={15} />
                  </a>
                </>
              )}
              {!item.files?.length &&
                !item.actions?.length &&
                !reply?.excerpt && (
                  <p>No linked action or reply was indexed for this request.</p>
                )}
            </section>
          </div>
        </div>
        <footer>
          {nodes.length > 1
            ? "Connections are based on prompt similarity. Use ← and → to move between requests. "
            : ""}
          An action or reply alone cannot confirm completion.
        </footer>
      </div>
    </dialog>
  );
}
