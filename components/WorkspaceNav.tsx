"use client";
import { usePathname } from "next/navigation";
import {useState,useEffect} from "react";
import {workspaceHref} from "./workspace-context";
import Link from "next/link";
import { routeActive, workspaceFor } from "./navigation";
import { Workspaces } from "./Workspaces";
import { SECTIONS } from "./Sidebar";
const links = new Map(
  SECTIONS.flatMap((s) => s.items.map((item) => [item.href, item] as const)),
);
export default function WorkspaceNav() {
  const path = usePathname(),
    group = workspaceFor(path);
  const [hash,setHash]=useState("");
  useEffect(()=>{
    const update=()=>setHash(location.hash);
    update();
    const events=["hashchange","popstate","oe:workspace"];
    events.forEach(name=>window.addEventListener(name,update));
    return ()=>events.forEach(name=>window.removeEventListener(name,update));
  },[path]);
  // These views already render their own selection-aware tabs.
  if (
    !group ||
    group[0] === "/runs" ||
    group[0] === "/collection" ||
    (group[0] === "/investigate" && path !== "/investigate") ||
    path === "/passages/read"
  )
    return null;
  return (
    <nav className="workspace-switcher" aria-label="Workspace views">
      {group.map((href) => {
        const { icon: Icon, label } = links.get(href)!;
        return (
          <Link
            key={href}
            href={workspaceHref(path,href,hash)}
            prefetch={false}
            aria-current={routeActive(path, href) ? "page" : undefined}
          >
            <Icon size={15} aria-hidden />
            {label}
          </Link>
        );
      })}
      {hash&&["/atlas","/passages","/museum","/research","/studio"].includes(path)&&<Workspaces href={path+hash} label={links.get(path)?.label||"Research"}/>}
    </nav>
  );
}
