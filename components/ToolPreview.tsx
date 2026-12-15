import { useState, useMemo } from "react";
import type { LiveTranscriptTurn } from "@/lib/live";
import { toolView } from "./transcript-reader";
export default function ToolPreview({
  preview,
  tool,
}: {
  preview: string;
  tool: LiveTranscriptTurn["tool"];
}) {
  const { kind, body } = useMemo(
    () => toolView(preview, tool),
    [preview, tool],
  );
  const lines = body.split("\n");
  const [expanded, setExpanded] = useState(false);
  const long = lines.length > 8 || body.length > 1200;
  const excerpt =
    long && !expanded ? lines.slice(0, 8).join("\n").slice(0, 1200) : body;
  const style =
    "mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] max-h-80 overflow-auto";
  return (
    <div className="mt-2 rounded border border-bd bg-bg p-2">
      <div className="flex gap-3 text-[11px] mb-1 text-fg-dim">
        <span>
          {kind} · {lines.length} {lines.length === 1 ? "line" : "lines"}
        </span>
        {long && (
          <button
            className="text-accent-soft"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Collapse" : "Show full preview"}
          </button>
        )}
      </div>
      <pre className={style} tabIndex={0} aria-label={kind + " preview"}>
        {kind === "Diff"
          ? excerpt.split("\n").map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith("+")
                    ? "text-accent-soft"
                    : line.startsWith("-")
                      ? "text-err"
                      : line.startsWith("@@")
                        ? "text-warn"
                        : ""
                }
              >
                {i > 0 && "\n"}
                {line}
              </span>
            ))
          : excerpt}
        {long && !expanded && "…"}
      </pre>
      {body !== preview && (
        <details className="mt-1 text-xs text-fg-muted">
          <summary className="cursor-pointer">Original preview</summary>
          <pre className={style} tabIndex={0}>
            {preview}
          </pre>
        </details>
      )}
    </div>
  );
}
