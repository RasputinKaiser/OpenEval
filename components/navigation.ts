export function routeActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/runs")
    return (
      pathname === "/runs" ||
      /^\/runs\/(?!new(?:\/|$)|compare(?:\/|$)|leaderboard(?:\/|$))[^/]+/.test(
        pathname,
      )
    );
  // /collection must not light up while its /collection/timeline sibling is active.
  if (href === "/collection")
    return (
      pathname === "/collection" || pathname.startsWith("/collection/session")
    );
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Keep old URLs and bookmarks intact. Only the home of each workspace
// is listed in primary navigation. Its other tools remain in the palette.
export const workspaces = [
  ["/passages", "/search", "/mining"],
  ["/live", "/activity"],
  ["/atlas", "/research", "/museum", "/studio"],
  ["/investigate", "/inventions", "/chronicle", "/lab"],
  [
    "/runs",
    "/runs/leaderboard",
    "/runs/compare",
    "/cases",
    "/runs/new",
    "/accuracy",
  ],
  ["/collection", "/collection/timeline"],
];
export function workspaceFor(path: string) {
  return workspaces.find((group) =>
    group.some((href) => routeActive(path, href)),
  );
}
export function workspaceActive(path: string, href: string) {
  return (workspaceFor(path)?.[0] ?? path) === href || routeActive(path, href);
}
