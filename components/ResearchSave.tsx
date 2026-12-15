"use client";
import { useSyncExternalStore, useState } from "react";
import { Bookmark, Check } from "lucide-react";
import { readItems, writeItems, notebookItems } from "./library-items";
export function ResearchSave({ href, title }: { href: string; title: string }) {
  const [failed, fail] = useState("");
  const state = useSyncExternalStore(
    notebookItems.subscribe,
    () => {
      const snapshot = notebookItems.getSnapshot();
      return snapshot.error
        ? "error"
        : snapshot.index?.has(href)
          ? "saved"
          : "new";
    },
    () => "new",
  );
  if (state === "saved")
    return (
      <a className="research-save" href="/collection/reading#research">
        <Check size={15} />
        Saved in library
      </a>
    );
  return (
    <button
      className="research-save"
      type="button"
      onClick={() => {
        try {
          const rows = readItems();
          if (!rows.some((x) => x.href === href))
            writeItems([
              {
                folder: "Reading library",
                title: title.slice(0, 200),
                note: "",
                href,
                at: Date.now(),
              },
              ...rows,
            ]);
          fail("");
        } catch {
          fail(href);
        }
      }}
    >
      <Bookmark size={15} />
      {state === "error" || failed === href
        ? "Check library storage"
        : "Save to library"}
    </button>
  );
}
