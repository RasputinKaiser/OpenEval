"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

// If pinned search and custom fields leave too little room for options,
// scroll the menu as one list. A fixed pixel threshold misses enlarged text.
export function pickerPlacement(above: number, below: number, preferred: number, rem: number) {
  const opensAbove = below < preferred && above > below;
  const maxHeight = Math.max(0, Math.floor(Math.min(preferred, opensAbove ? above : below)));
  return { above: opensAbove, maxHeight, scrollTogether: maxHeight < 16 * rem };
}

export function useSearchablePicker(id?: string, preferredHeight = 320) {
  const generatedId = useId();
  const listId = `${id ?? generatedId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [placement, setPlacement] = useState({ above: false, maxHeight: preferredHeight, scrollTogether: false });

  useLayoutEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const bottomNav = document.querySelector<HTMLElement>(".mobile-nav-shell");
    function measure() {
      const trigger = triggerRef.current?.getBoundingClientRect();
      if (!trigger) return;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const navTop = bottomNav?.getBoundingClientRect();
      const bottomEdge = navTop && navTop.height > 0 ? Math.min(bottom, navTop.top) : bottom;
      const below = bottomEdge - trigger.bottom - 8;
      const above = trigger.top - top - 8;
      const next = pickerPlacement(above, below, preferredHeight, parseFloat(getComputedStyle(document.documentElement).fontSize));
      setPlacement((current) => current.above === next.above && current.maxHeight === next.maxHeight && current.scrollTogether === next.scrollTogether
        ? current
        : next);
    }
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, [open, preferredHeight]);

  function close() {
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  }

  function toggle() {
    if (open) close();
    else setOpen(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!open || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }

    const list = listRef.current;
    if (!list) return;
    const fromSearch = event.target === searchRef.current;
    const fromOption = event.target instanceof HTMLElement && list.contains(event.target);
    if (!fromSearch && !fromOption) return;
    const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
    if (!arrow && (!fromOption || (event.key !== "Home" && event.key !== "End"))) return;
    const options = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="option"]:not([disabled])'));
    if (fromSearch && query.trim()) options.shift(); // Skip the default when looking for a named option.
    if (options.length === 0) return;

    event.preventDefault();
    event.stopPropagation();
    if (fromSearch) {
      options[event.key === "ArrowUp" ? options.length - 1 : 0].focus();
      return;
    }
    const index = options.findIndex((option) => option === event.target);
    if (event.key === "ArrowUp" && index <= 0) {
      searchRef.current?.focus();
      return;
    }
    const next = event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
      : event.key === "ArrowUp" ? index - 1 : Math.min(index + 1, options.length - 1);
    options[next]?.focus();
  }

  return { open, query, setQuery, close, toggle, onKeyDown, listId, triggerRef, searchRef, listRef, placement };
}
