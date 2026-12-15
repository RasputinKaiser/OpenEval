"use client";
import React, { memo, useState, type ReactNode } from "react";
const inline = (s: string) =>
  s
    .split(/(\*\*[^*\n]{1,240}\*\*|`[^`\n]{1,250}`)/g)
    .map((t, i) =>
      i % 2 === 0 ? (
        t
      ) : t.startsWith("`") ? (
        <code key={i}>{t.slice(1, -1)}</code>
      ) : (
        <strong key={i}>{t.slice(2, -2)}</strong>
      ),
    );
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((x) => x.trim());
// Keep this renderer inert. No HTML, embedded media or assistant-authored URLs
// are evaluated. The exact displayed excerpt remains available in plain text.
export function blocks(text: string) {
  const lines = text.split("\n"),
    out: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      heading = /^#{1,5}\s+(.+)/.exec(line);
    if (!line.trim()) continue;
    if (line.startsWith("```")) {
      let end = i + 1;
      while (end < lines.length && !lines[end].startsWith("```")) end++;
      if (end === lines.length) end = -1;
      const code = lines.slice(i + 1, end === -1 ? undefined : end);
      out.push(
        <figure key={i}>
          <figcaption>
            {line.slice(3) || "Code"} {end < 0 && " · continued beyond preview"}
          </figcaption>
          <pre tabIndex={0}>
            {code.map((v, j) => (
              <span
                key={j}
                data-diff={line.includes("diff") ? v[0] : undefined}
              >
                {v}
                {"\n"}
              </span>
            ))}
          </pre>
        </figure>,
      );
      i = end < 0 ? lines.length : end;
    } else if (heading) out.push(<h4 key={i}>{inline(heading[1])}</h4>);
    else if (
      line.includes("|") &&
      lines[i + 1]?.includes("|") &&
      cells(lines[i + 1]).every((c) => /^:?-{3,}:?$/.test(c))
    ) {
      const header = cells(line),
        rows: string[][] = [];
      i++;
      while (lines[i + 1]?.includes("|")) rows.push(cells(lines[++i]));
      out.push(
        <div className="message-table" key={i} tabIndex={0}>
          <table>
            <thead>
              <tr>
                {header.map((h, j) => (
                  <th key={j}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {r.map((v, j) => (
                    <td key={j}>{inline(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^\s*[-*] /.test(line)) {
      const items = [line];
      while (/^\s*[-*] /.test(lines[i + 1] ?? "")) items.push(lines[++i]);
      out.push(
        <ul key={i}>
          {items.map((x, j) => (
            <li key={j}>{inline(x.trim().slice(2))}</li>
          ))}
        </ul>,
      );
    } else if (line.startsWith("> "))
      out.push(<blockquote key={i}>{inline(line.slice(2))}</blockquote>);
    else out.push(<p key={i}>{inline(line)}</p>);
  }
  return out;
}
export default memo(function MessageBody({ text }: { text: string }) {
  const [raw, show] = useState(false);
  const rich =
    text.length <= 32000 &&
    /^(?:#{1,5} |\s*[-*] |\x60{3}|> |\|)|\*\*|\x60[^\x60\n]+\x60/m.test(text);
  return (
    <div className="message-body" data-reading="prose">
      {rich && (
        <button type="button" onClick={() => show(!raw)}>
          {raw ? "Formatted" : "Plain text"}
        </button>
      )}
      {rich && !raw ? blocks(text) : <p>{text}</p>}
    </div>
  );
});
