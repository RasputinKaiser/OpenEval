"use client";

import {watchHistoryIntent} from "./prepare-history";
import {workspaceActive as isActive} from "./navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { TextSearch, BookMarked, PanelsTopLeft, Telescope, History, GitBranch, LibraryBig, Landmark, Orbit, Map as AtlasIcon, Search, ChartNoAxesCombined, Activity, Gauge, FileText, GitCompareArrows, LayoutDashboard, Radio, Plus, ShieldCheck, Terminal, Plug, Trophy, PanelLeftClose, PanelLeftOpen, Settings, Boxes, TrendingUp } from "lucide-react";
import clsx from "clsx";
import ThemeToggle from "./ThemeToggle";
import SupportLinks from "./SupportLinks";
import { installedReleaseUrl } from "../lib/releases";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { cachedFetch } from "@/lib/cached-fetch";
import packageMetadata from "@/package.json";

interface NavItem { href: string; label: string; icon: typeof Activity }
interface NavSection { label: string | null; items: NavItem[] }

// Desktop, mobile and command search use the same destination groups.
export const SECTIONS: NavSection[] = [
  {
    label: null,
    items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "History",
    items: [
      { href: "/collection", label: "Collection", icon: Boxes },
      { href: "/collection/reading", label: "Reading library", icon: BookMarked },
      { href: "/passages", label: "Deep search", icon: TextSearch },
      { href: "/search", label: "Search history", icon: Search },
      { href: "/collection/timeline", label: "Timeline", icon: TrendingUp },
      { href: "/mining", label: "Transcript mining", icon: FileText },
    ],
  },
  {
    label: "Observe",
    items: [
      { href: "/telemetry", label: "Telemetry", icon: Gauge },
      { href: "/live", label: "Live", icon: Radio },
      { href: "/activity", label: "Event activity", icon: ChartNoAxesCombined },
    ],
  },
  {
    label: "Research",
    items: [
      { href: "/investigate", label: "Investigate", icon: PanelsTopLeft },
      { href: "/inventions", label: "Invention atlas", icon: Telescope },
      { href: "/chronicle", label: "Development replay", icon: History },
      { href: "/lab", label: "Source history", icon: GitBranch },
    ],
  },
  {
    label: "Projects",
    items: [
      { href: "/atlas", label: "Activity atlas", icon: AtlasIcon },
      { href: "/research", label: "Project research", icon: LibraryBig },
      { href: "/museum", label: "Project museum", icon: Landmark },
      { href: "/studio", label: "Research studio", icon: Orbit },
    ],
  },
  {
      label: "Evaluate",
      items: [
        { href: "/runs", label: "Runs", icon: Activity },
        { href: "/runs/leaderboard", label: "Leaderboard", icon: Trophy },
        { href: "/runs/compare", label: "Compare", icon: GitCompareArrows },
        { href: "/cases", label: "Cases", icon: FileText },
        { href: "/runs/new", label: "New Run", icon: Plus },
        { href: "/accuracy", label: "Accuracy", icon: ShieldCheck },
      ],
  },
  {
    label: "System",
    items: [
      { href: "/harnesses", label: "Harnesses", icon: Plug },
      { href: "/diagnostics", label: "Diagnostics", icon: Activity },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];


const destinations=new Map(SECTIONS.flatMap(s=>s.items.map(item=>[item.href,item] as const)));
function section(label:string|null,...routes:string[]):NavSection{
  const names:Record<string,string>={"/atlas":"Projects","/runs":"Evaluations","/passages":"Search"};
  return {label,items:routes.map(href=>{
    const item=destinations.get(href)!;
    return {...item,label:names[href]??item.label};
  })};
}
export const PRIMARY_SECTIONS=[
  section(null,"/"),
  section("History","/collection","/telemetry","/passages","/collection/reading","/live"),
  section("Workspaces","/investigate","/atlas","/runs"),
  section("System","/harnesses","/diagnostics","/settings"),
];

export default function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [ready,setReady]=useState(false);
  useEffect(watchHistoryIntent,[]);
  const [runningCount, setRunningCount] = useState(0);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("openeval-sidebar-collapsed") === "1");
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    if(!ready)return;
    try { localStorage.setItem("openeval-sidebar-collapsed", collapsed ? "1" : "0"); } catch {}
  }, [collapsed,ready]);

  useVisibilityPoll(async (signal) => {
    const data = await cachedFetch<{ runningCount?: number }>("/api/runs");
    if (!signal.aborted && typeof data.runningCount === "number") setRunningCount(data.runningCount);
  }, 15000);

  return (
    <aside className={clsx(
      "sidebar-shell relative md:sticky md:top-0 md:h-dvh md:self-start z-[130] hidden shrink-0 border-b border-bd backdrop-blur md:flex md:flex-col md:border-b-0 md:border-r transition-[width]",
      collapsed ? "md:w-14" : "md:w-60"
    )}>
      <div className="shrink-0 px-4 py-3 md:border-b md:border-bd md:py-5">
        <div className="flex items-center gap-2">
          <div className="size-7 rounded-md bg-gradient-to-br from-accent to-accent-soft grid place-items-center shrink-0">
            <Terminal className="size-4 text-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight">OpenEval</div>

            </div>
          )}
        </div>
      </div>
      <button type="button" className="shell-jump" aria-label="Find a page or search transcripts" title="Find a page or search transcripts (⌘ K or Ctrl K)" onClick={()=>window.dispatchEvent(new Event("openeval:open-palette"))}>
        <Search aria-hidden size={16}/>{!collapsed&&<>Jump to… <kbd>⌘ K</kbd></>}
      </button>
      <nav aria-label="Primary" className="sidebar-nav flex gap-1 overflow-x-auto px-2 pb-2 md:flex-1 md:flex-col md:space-y-0.5 md:min-h-0 md:overflow-y-auto md:overflow-x-hidden md:p-2">
        {PRIMARY_SECTIONS.map((section, si) => (
          <div key={section.label ?? si} className="flex gap-1 md:block md:space-y-0.5 shrink-0">
            {section.label && !collapsed && (
              <div className="hidden px-3 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wider text-fg-muted select-none md:block">{section.label}</div>
            )}
            {section.label && collapsed && <div className="hidden md:block mx-2 my-2 border-t border-bd-subtle" />}
            {section.items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              const showBadge = item.href === "/runs" && runningCount > 0;
              return (
                <Link
                  key={item.href}
                  prefetch={false}
                  href={item.href==="/" ? "/?dashboard=1" : item.href}
                  title={collapsed ? item.label : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  data-tooltip={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={clsx(
                    "sidebar-link relative flex shrink-0 items-center gap-2 rounded-md text-sm",
                    collapsed ? "md:justify-center md:px-0 px-3 py-3 md:py-2" : "px-3 py-3 md:py-2",
                    active && "sidebar-link--active",
                  )}
                >
                  {active && <div aria-hidden="true" className="sidebar-link__indicator absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-full" />}
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  {/* Collapsed hides the label visually (md+) but keeps it for AT. */}
                  <span className={clsx(collapsed && "md:sr-only")}>{item.label}</span>
                  {showBadge && (
                    <span aria-hidden="true" className="sidebar-running-dot absolute right-1 top-1.5 size-2 rounded-full animate-pulse" />
                  )}
                  {showBadge && (
                    <span className="sr-only">{runningCount} running</span>
                  )}
                  {showBadge && !collapsed && (
                    <span aria-hidden="true" className="sidebar-running-count ml-auto rounded-full px-1.5 text-[10px] mono tabular-nums">{runningCount}</span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="hidden border-t border-bd md:block">
        <details className="shell-support"><summary aria-label="Project and support">{collapsed?"?":"Project and support"}</summary>
        <SupportLinks compact collapsed={collapsed} headingId="desktop-support-links-title" /></details>
      </div>
      <div className={clsx("hidden shrink-0 border-t border-bd md:flex md:items-center md:justify-between", collapsed ? "p-1" : "p-3")}>
        {!collapsed && (
          <a
            href={installedReleaseUrl(packageMetadata.version)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[10px] text-fg-dim mono underline decoration-transparent underline-offset-2 transition-colors hover:text-accent-soft hover:decoration-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={`OpenEval release v${packageMetadata.version}`}
            title={`OpenEval release v${packageMetadata.version}`}
            data-testid="release-version"
          >
            v{packageMetadata.version}
          </a>
        )}
        <div className={clsx("flex items-center gap-1", collapsed && "flex-col")} >
          <ThemeToggle collapsed={collapsed} />
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="sidebar-collapse-button min-h-10 min-w-10 flex items-center justify-center rounded-md text-fg-dim transition-colors"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" className="size-4" /> : <PanelLeftClose aria-hidden="true" className="size-4" />}
          </button>
        </div>
      </div>
    </aside>
  );
}
