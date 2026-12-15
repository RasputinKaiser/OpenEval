"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { Plug, Settings } from "lucide-react";

const ITEMS = [
  { href: "/harnesses", label: "Harnesses", detail: "CLIs & collection", icon: Plug },
  { href: "/settings", label: "Settings", detail: "Defaults & storage", icon: Settings },
];

/** Both System pages share these labels and allow long values to wrap. */
export function SystemMetric({ icon: Icon, label, value, detail, tone }: {
  icon: typeof Plug; label: string; value: string; detail: string; tone?: "ok" | "warn";
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-fg-dim">
        <Icon aria-hidden="true" className={clsx("size-3.5 shrink-0", tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-accent-soft")} />
        {label}
      </div>
      <div className={clsx("mt-1 text-base font-semibold mono", tone === "warn" && "text-warn")}>{value}</div>
      <div className="mt-0.5 text-[10px] text-fg-dim">{detail}</div>
    </div>
  );
}

/** Compact local navigation keeps the two System tools connected on mobile. */
export default function SystemNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="System" className="system-nav mb-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.25rem),1fr))] gap-1 rounded-xl">
      {ITEMS.map(({ href, label, detail, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={clsx(
              "system-nav__item flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.98]",
              active && "system-nav__item--active",
            )}
          >
            <Icon aria-hidden="true" className={clsx("system-nav__icon size-4 shrink-0", active ? "text-accent-soft" : "")} />
            <span className="min-w-0">
              <span className="block font-medium leading-4">{label}</span>
              <span className="block text-[11px] leading-4 text-fg-muted">{detail}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
