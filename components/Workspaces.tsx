"use client";
import { useRef, useState } from "react";
import { FolderOpen, Plus, X } from "lucide-react";
import { updateWorkspace, workspaces, type Workspace } from "./workspace-store";
import s from "./workspaces.module.css";
export function Workspaces({ href, label }: { href: string; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, set] = useState<Workspace[]>([]),
    [draft, edit] = useState<Workspace>(),
    [message, say] = useState(""),
    [dirty, mark] = useState(false);
  function fresh() {
    edit({ name: "", id: crypto.randomUUID(), at: 0, notes: "", points: [] });
    mark(false);
    say("");
  }
  function open() {
    try {
      const next = workspaces();
      set(next);
      if (!draft) fresh();
    } catch {
      say("Browser storage could not be read. Existing saves were left alone.");
    }
    dialog.current?.showModal();
  }
  function patch(p: Partial<Workspace>) {
    if (draft) {
      edit({ ...draft, ...p });
      mark(true);
      say("");
    }
  }
  function save(add: boolean) {
    if (!draft) return;
    const name = draft.name.trim() || label.slice(0, 100);
    const points = add
      ? [
          { href, label: label.slice(0, 256) },
          ...draft.points.filter((p) => p.href !== href),
        ]
      : draft.points;
    if (points.length > 40 || (!draft.at && rows.length >= 60)) {
      say("Limit reached. Keep up to 60 workspaces and 40 positions each.");
      return;
    }
    const item = { ...draft, points, name, at: Date.now() };
    try {
      set(updateWorkspace(item, draft.at || undefined));
      edit(item);
      mark(false);
      say("Saved in this browser.");
    } catch (e) {
      say(
        e instanceof Error && e.message.includes("another tab")
          ? e.message
          : "Could not save. Check browser storage.",
      );
    }
  }
  return (
    <>
      <button onClick={open}>
        <FolderOpen size={16} />
        Workspaces
      </button>
      <dialog ref={dialog} className={s.modal} aria-labelledby="folders-title">
        <header>
          <h2 id="folders-title">Workspaces</h2>
          <button
            aria-label="Close workspaces"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </header>
        <div className={s.layout}>
          <nav aria-label="Saved investigations">
            <button disabled={dirty} onClick={fresh}>
              <Plus size={16} />
              New workspace
            </button>
            {rows.map((r) => (
              <button
                key={r.id}
                aria-pressed={draft?.id === r.id}
                disabled={dirty}
                onClick={() => {
                  edit(r);
                  say("");
                }}
              >
                {r.name} · {r.points.length}
              </button>
            ))}
          </nav>
          {draft && (
            <section>
              <label>
                Name
                <input
                  value={draft.name}
                  maxLength={100}
                  placeholder={label.slice(0, 100)}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              <label>
                Research notes
                <textarea
                  rows={4}
                  maxLength={12000}
                  value={draft.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                />
              </label>
              <div className={s.actions}>
                <button onClick={() => save(true)}>Save current view</button>
                <button disabled={!dirty} onClick={() => save(false)}>
                  Save edits
                </button>
                {dirty && (
                  <button
                    onClick={() => {
                      const prior = rows.find((x) => x.id === draft.id);
                      if (prior) {
                        edit(prior);
                        mark(false);
                      } else fresh();
                    }}
                  >
                    Discard edits
                  </button>
                )}
              </div>
              <p>
                {dirty
                  ? "Save or discard edits before opening a position."
                  : "Save multiple turns, searches and commits here. Notes stay in this browser."}
              </p>
              {draft.points.map((p, i) => (
                <div key={p.href} className={s.point}>
                  <a
                    aria-disabled={dirty}
                    href={dirty ? undefined : p.href}
                    onClick={() => {
                      if (!dirty) dialog.current?.close();
                    }}
                  >
                    {p.label}
                  </a>
                  <button
                    aria-label={"Remove position " + (i + 1)}
                    onClick={() =>
                      patch({ points: draft.points.filter((x) => x !== p) })
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
        <p role="status">{message}</p>
      </dialog>
    </>
  );
}
