import {identityColor} from "@/lib/identity-color";
export function harnessColor(id?:string){return id?identityColor(id):"#5a5a63";}

export default function HarnessBadge({ harness, bin, version }: { harness?: string; bin?: string | null; version?: string | null }) {
  if (!harness) return null;
  const color = harnessColor(harness);
  return (
    <span
      className="inline-flex items-center gap-1 text-[9px] uppercase tracking-[0.12em] mono px-1.5 py-0.5 rounded shrink-0"
      style={{ color, backgroundColor: `color-mix(in srgb,${color} 13%,transparent)` }}
      title={bin ? `${bin}${version ? ` · ${version}` : ""}` : harness}
    >
      {harness}
      {version && <span className="normal-case tracking-normal opacity-70">v{version.split(" ")[0].slice(0, 12)}</span>}
    </span>
  );
}
