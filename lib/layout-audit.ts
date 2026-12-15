// A local, read-only DOM probe. Never include text, values, data attributes,
// arbitrary class names or link targets in the report.
export const auditWidths = [360, 820, 1024, 1280];
export const coreRoutes = [
  "/collection",
  "/museum",
  "/telemetry",
  "/live",
  "/collection/timeline",
  "/",
];
export const allRoutes = [
  ...coreRoutes,
  "/collection/reading",
  "/passages",
  "/search",
  "/mining",
  "/activity",
  "/investigate",
  "/inventions",
  "/chronicle",
  "/lab",
  "/atlas",
  "/research",
  "/studio",
  "/runs",
  "/runs/leaderboard",
  "/runs/compare",
  "/cases",
  "/runs/new",
  "/accuracy",
  "/harnesses",
  "/diagnostics",
  "/settings",
];
// These are extra states of an existing page. The ordinary top/middle/bottom
// samples never expand the Quality panel or exercise its sticky tab bar.
export function auditTargets(routes: readonly string[]) {
  return routes.flatMap(route => route === "/collection"
    ? [route, "/collection?section=fidelity#fidelity", "/collection?section=sessions#sessions"]
    : [route]);
}
type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
export function intersection(a: Bounds, b: Bounds) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 3 && h > 3 ? Math.round(Math.min(w, h)) : 0;
}
export type Finding = {
  kind: "overlap" | "overflow" | "clipped" | "viewport";
  px: number;
  selector: string;
  other?: string;
};
export type AuditRow = {
  path: string;
  width: number;
  issues: Finding[];
  examined: number;
  incomplete: boolean;
  reason?: string;
};
function selector(node: Element) {
  const path: string[] = [];
  for (
    let el: Element | null = node;
    el && el.tagName !== "BODY";
    el = el.parentElement
  ) {
    let index = 1;
    for (
      let prev = el.previousElementSibling;
      prev;
      prev = prev.previousElementSibling
    )
      index++;
    path.unshift(el.localName + ":nth-child(" + index + ")");
  }
  return "body > " + path.join(" > ");
}
// Only check a heading immediately after a deliberate jump. Covering text
// on its way off screen is expected during ordinary scrolling.
export function headingOverlap(doc: Document, section: HTMLElement): Finding | undefined {
  const nav = doc.querySelector("main .timeline-section-nav");
  const heading = section.querySelector("h2,summary");
  if (!nav || !heading) return;
  const px = intersection(nav.getBoundingClientRect(), heading.getBoundingClientRect());
  if (px) return {kind: "overlap", px, selector: selector(heading), other: selector(nav)};
}

// The fixed phone bar sits outside main. Its grid cells can fit perfectly
// while centered label text projects past the cells into a neighboring link.
export function mobileLabelOverlaps(doc: Document): Finding[] {
  const issues: Finding[] = [];
  const labels = Array.from(doc.querySelectorAll(".mobile-nav__item > span"), el => ({
    el, box: el.getBoundingClientRect(),
  }));
  for (let i = 0; i < labels.length; i++) {
    const a = labels[i];
    for (let j = 0; j < i; j++) {
      const b = labels[j];
      const px = intersection(a.box, b.box);
      if (px) issues.push({ kind: "overlap", px, selector: selector(a.el), other: selector(b.el) });
    }
  }
  return issues;
}

export function measureLayout(doc: Document, width: number) {
  const win = doc.defaultView!;
  const out = mobileLabelOverlaps(doc);
  const root = doc.querySelector("main");
  if (!root) throw Error("Page not ready");
  const spill = doc.documentElement.scrollWidth - width;
  if (spill > 3) out.push({ kind: "viewport", px: spill, selector: "html" });
  let examined = 0;
  const style = new WeakMap<Element, CSSStyleDeclaration>();
  function css(el: Element) {
    let v = style.get(el);
    if (!v) {
      v = win.getComputedStyle(el);
      style.set(el, v);
    }
    return v;
  }
  // A clipped row can have a valid client rect behind another section.
  // Intersect each box with its scrolling ancestors before counting it.
  const bounds = new WeakMap<Element, Bounds>();
  function viewport(el: Element): Bounds {
    const old = bounds.get(el);
    if (old) return old;
    let clip = el.parentElement
      ? viewport(el.parentElement)
      : { left: 0, top: 0, right: width, bottom: win.innerHeight };
    const s = css(el);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") {
      const r = el.getBoundingClientRect();
      clip = {
        left:
          s.overflowX === "visible" ? clip.left : Math.max(clip.left, r.left),
        right:
          s.overflowX === "visible"
            ? clip.right
            : Math.min(clip.right, r.right),
        top: s.overflowY === "visible" ? clip.top : Math.max(clip.top, r.top),
        bottom:
          s.overflowY === "visible"
            ? clip.bottom
            : Math.min(clip.bottom, r.bottom),
      };
    }
    bounds.set(el, clip);
    return clip;
  }
  const visible = (el: Element, r: DOMRect) =>
    r.width > 3 &&
    r.height > 3 &&
    r.right > 0 &&
    r.bottom > 0 &&
    r.left < width &&
    r.top < win.innerHeight &&
    css(el).visibility === "visible" &&
    css(el).opacity !== "0" &&
    (!el.parentElement || intersection(viewport(el.parentElement), r) > 0) &&
    (!el.checkVisibility ||
      el.checkVisibility({
        contentVisibilityAuto: true,
        opacityProperty: true,
        visibilityProperty: true,
      }));
  const elements = root.querySelectorAll<HTMLElement>(
    "section,article,header,footer,aside,nav,div,form,label,button,a,select,p,h1,h2,h3,span,strong,summary,li,ul,table,td,th,img,svg,input,textarea",
  );
  let capped = false;
  for (const el of elements) {
    const rect = el.getBoundingClientRect();
    if (!visible(el, rect)) continue;
    if (++examined > 1600 || out.length >= 32) {
      capped = true;
      break;
    }
    const s = css(el);
    const excess = el.scrollWidth - el.clientWidth;
    // Ignore an ancestor's propagated scroll extent when its direct child
    // boxes fit and the only wide descendant owns a scrollable viewport.
    const contained =
      excess > 5 &&
      s.overflowX === "visible" &&
      el.childElementCount &&
      [...el.children].every(
        (child) => child.getBoundingClientRect().right <= rect.right + 2,
      ) &&
      [...el.querySelectorAll("div")].some(
        (child) =>
          child.scrollWidth > child.clientWidth + 5 &&
          ["auto", "scroll"].includes(css(child).overflowX),
      );
    // Scroll wells, ellipses, and deliberately clamped previews own their overflow.
    if (
      !contained &&
      el.clientWidth > 8 &&
      excess > 5 &&
      s.overflowX !== "scroll" &&
      s.overflowX !== "auto" &&
      s.textOverflow !== "ellipsis" &&
      !(Number(s.webkitLineClamp) > 0)
    ) {
      const off = rect.left < 0 || rect.right > width + 2;
      if (
        s.overflowX === "hidden" ||
        s.overflowX === "clip" ||
        (!off && el.scrollWidth + rect.left > width + 3) ||
        (!el.childElementCount && s.overflowX === "visible")
      )
        out.push({
          kind: s.overflowX === "visible" ? "overflow" : "clipped",
          px: excess,
          selector: selector(el),
        });
    }
    if (
      !/(grid|flex)/.test(s.display) ||
      el.children.length < 2 ||
      el.children.length > 80
    )
      continue;
    const boxes: { child: Element; box: DOMRect }[] = [];
    for (const child of el.children) {
      const box = child.getBoundingClientRect();
      if (
        !visible(child, box) ||
        !["static", "relative"].includes(css(child).position)
      )
        continue;
      for (const prev of boxes) {
        const px = intersection(box, prev.box);
        if (px) {
          out.push({
            kind: "overlap",
            px,
            selector: selector(child),
            other: selector(prev.child),
          });
          break;
        }
      }
      boxes.push({ child, box });
    }
  }
  return { issues: out, examined, incomplete: capped };
}
