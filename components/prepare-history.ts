// A deliberate hover or keyboard focus may overlap the next reader startup.
// Only send predefined requests, never the link's search parameters or hash.
export function preparationFor(path: string) {
  if (path === "/passages")
    return { view: "passages", corpus: "combined", deep: true, semantic: true };
  if (path === "/museum" || path === "/studio")
    return {
      view: path === "/studio" ? "history" : "museum",
      overviewOnly: true,
    };
}
export function watchHistoryIntent() {
  let target: HTMLAnchorElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const recent = new Map<string, number>();
  function clear() {
    clearTimeout(timer);
    target = undefined;
  }
  function enter(event: Event) {
    const link =
      event.target instanceof Element ? event.target.closest("a") : null;
    if (link === target) return;
    clear();
    if (
      !link ||
      link.origin !== location.origin ||
      link.pathname === location.pathname ||
      link.search ||
      link.hash ||
      (event instanceof PointerEvent && event.pointerType === "touch")
    )
      return;
    const path = link.pathname;
    const body = preparationFor(path);
    if (!body || Date.now() - (recent.get(path) ?? 0) < 15000) return;
    target = link;
    timer = setTimeout(() => {
      if (document.hidden || !link.isConnected) return;
      recent.set(path, Date.now());
      void fetch("/api/atlas", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenEval-Prepare": "1",
        },
        body: JSON.stringify(body),
      })
        .then((r) => {
          if (!r.ok) recent.delete(path);
        })
        .catch(() => recent.delete(path));
    }, 220);
  }
  function leave(e: MouseEvent | FocusEvent) {
    if (
      target?.contains(e.target as Node) &&
      !(e.relatedTarget instanceof Node && target.contains(e.relatedTarget))
    )
      clear();
  }
  document.addEventListener("pointerover", enter);
  document.addEventListener("pointerout", leave);
  document.addEventListener("focusin", enter);
  document.addEventListener("focusout", leave);
  return () => {
    clear();
    document.removeEventListener("pointerover", enter);
    document.removeEventListener("pointerout", leave);
    document.removeEventListener("focusin", enter);
    document.removeEventListener("focusout", leave);
  };
}
