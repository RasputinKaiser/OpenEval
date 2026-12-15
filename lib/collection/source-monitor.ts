import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS_DESC_DIR } from "../config";
import { allCollectionSources } from "./sources";

export function monitorRoots() {
  return [HARNESS_DESC_DIR,...allCollectionSources().filter(s=>s.parseable).flatMap(s=>s.roots)]
    .map(root=>path.resolve(root.replace(/^~(?=\/|$)/,os.homedir())));
}

// Events invalidate the snapshot. Discovery remains authoritative for
// renames, missed events, new roots and changes to source descriptors.
export class SourceMonitor {
  private handles = new Map<string,fs.FSWatcher>();
  private timer?: NodeJS.Timeout;
  private first = 0;
  private poll?: NodeJS.Timeout;
  private sample = new Map<string,string>();
  metadataChanges = 0;
  get sampled() { return this.sample.size; }

  // Some long-lived writers append without issuing a directory event.
  // Sample recent files plus parents (for siblings) without walking the tree.
  trackRecent(rows: {path?:string; lastEventAt:number; archived?:boolean}[]) {
    const paths = new Set(this.handles.keys());
    const recent = rows.filter(row=>row.path && !row.archived).sort((a,b)=>b.lastEventAt-a.lastEventAt);
    for (const row of recent) {
      if (paths.size>=80) break;
      const file = row.path!;
      if (!Array.from(this.handles.keys()).some(root=>file.startsWith(root+path.sep))) continue;
      paths.add(file);
      paths.add(path.dirname(file));
      if (file.endsWith(".db")) paths.add(file+"-wal");
    }
    this.sample.clear();
    for (const file of paths) this.sample.set(file,this.stamp(file));
    this.poll ??= setInterval(()=>this.checkMetadata(),3000);
    this.poll.unref();
  }
  private stamp(file:string) {
    try {
      const s=fs.statSync(file,{throwIfNoEntry:false});
      return s ? [s.ino,s.size,s.mtimeMs,s.ctimeMs].join("/") : "";
    } catch { return ""; }
  }
  checkMetadata() {
    if (this.dirty) return;
    for (const [file,old] of this.sample) {
      if (old!==this.stamp(file)) {
        this.metadataChanges++;
        this.changed();
        break;
      }
    }
  }
  failures = 0;
  batches = 0;
  dirty = false;
  constructor(private notify:()=>void) {}
  get roots() { return this.handles.size; }
  reconcile(roots:string[]) {
    const wanted = new Set(roots.filter(root=>fs.existsSync(root)));
    for (const [root,h] of this.handles) if (!wanted.has(root)) { h.close(); this.handles.delete(root); }
    // Directory notifications can be lost while the initial inventory is
    // still scanning. Arm root metadata sampling before that first scan.
    for (const file of this.sample.keys()) {
      if (![...wanted].some(root=>file===root || file.startsWith(root+path.sep))) this.sample.delete(file);
    }
    for (const root of wanted) if (!this.sample.has(root)) this.sample.set(root,this.stamp(root));
    this.poll ??= setInterval(()=>this.checkMetadata(),3000);
    this.poll.unref();
    this.failures = 0;
    for (const root of wanted) {
      if (this.handles.has(root)) continue;
      try {
        const handle = fs.watch(root,{persistent:false,recursive:true}, (event,name)=>{
          if (!name || event==="rename" || /\.(jsonl?|ndjson|ya?ml|db|sqlite3?)(-wal)?$/i.test(name)) this.changed();
        });
        handle.on("error",()=>{handle.close(); this.handles.delete(root); this.failures++; this.changed();});
        this.handles.set(root,handle);
      } catch { this.failures++; }
    }
  }
  changed() {
    if (this.dirty) return;
    this.first ||= Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(()=>{
      this.first = 0;
      this.batches++;
      this.dirty = true;
      this.notify();
    },Math.min(600,Math.max(0,this.first+3000-Date.now())));
    this.timer.unref();
  }
  close() {
    clearInterval(this.poll);
    this.poll=undefined;
    this.sample.clear();
    clearTimeout(this.timer);
    for (const h of this.handles.values()) h.close();
    this.handles.clear();
  }
}
