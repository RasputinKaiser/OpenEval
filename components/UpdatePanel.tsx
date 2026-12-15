"use client";

import { useEffect, useRef, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import packageInfo from "@/package.json";
import { installedReleaseUrl, PROJECT_SITE_URL, REPOSITORY_URL } from "@/lib/releases";

const { version } = packageInfo;

type Release = { installed: string; latest: string; available: boolean; url: string };

export default function UpdatePanel() {
  const [release, setRelease] = useState<Release | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function check() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError("");
    setRelease(null);
    try {
      const response = await fetch("/api/updates", { signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not check for updates.");
      setRelease(result);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not check for updates.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <section aria-labelledby="updates-title" className="mb-6 rounded-xl border border-bd bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h2 id="updates-title" className="flex items-center gap-2 text-base font-semibold"><Download aria-hidden="true" className="size-4 text-accent" /> OpenEval updates</h2>
        <p className="mt-1 text-sm text-muted">Installed version <span className="font-mono tabular-nums text-fg">{version}</span></p></div>
      <button type="button" className="analysis-control min-h-11" onClick={check} disabled={busy}>
        <RefreshCw aria-hidden="true" className={`size-4 ${busy ? "animate-spin motion-reduce:animate-none" : ""}`} />{busy ? "Checking…" : "Check for updates"}
      </button>
    </div>
    <p className="mt-3 text-sm text-muted">Checks GitHub only when you ask. Your sessions and settings are not sent.</p>
    <div aria-live="polite" aria-atomic="true" className="mt-3 text-sm">
      {error ? <p className="text-err">{error}</p> : release ? <p>{release.available ? `${release.latest} is available.` : `You’re up to date. The latest stable release is ${release.latest}.`}</p> : null}
    </div>
    <nav aria-label="OpenEval resources" className="mt-2 flex flex-wrap gap-x-5 text-sm">
      {[
        [release?.available ? "Read update notes" : "Installed release notes", release?.available ? release.url : installedReleaseUrl(version)],
        ["Interactive tour", PROJECT_SITE_URL + "#explore"],
        ["Setup guide", REPOSITORY_URL + "/blob/main/docs/getting-started.md"],
      ].map(([label, href]) => (
        <a key={label} className="inline-flex min-h-11 items-center gap-2 rounded-md text-accent underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" href={href} target="_blank" rel="noopener noreferrer">
          {label}<ExternalLink aria-hidden="true" className="size-3.5" />
        </a>
      ))}
    </nav>
    <details className="mt-2 text-sm"><summary className="min-h-11 cursor-pointer py-3 font-medium">How to install an update</summary>
      <div className="space-y-3 text-muted">
        <p>Check for updates first. Stop OpenEval and any evaluations, back up your data folder and save local edits. In a Git checkout, run</p>
        <pre className="overflow-x-auto rounded-lg border border-bd p-3 text-xs text-fg"><code>{"git status --short\ngit fetch origin --tags"}</code></pre>
        {release?.available ? <>
          <p>Once the checkout is clean, switch to {release.latest} and restart.</p>
          <pre className="overflow-x-auto rounded-lg border border-bd p-3 text-xs text-fg"><code>{`git switch --detach ${release.latest}\nnpm run open`}</code></pre>
        </> : <p>When a newer stable release is available, its exact install command will appear here.</p>}
        <p>Keep your data root and environment settings. The launcher prepares changed dependencies and rebuilds the app automatically. For a source archive, follow the setup guide.</p>
      </div>
    </details>
  </section>;
}
