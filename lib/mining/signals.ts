import {createHash} from "node:crypto";
import type {LiveTranscriptTurn} from "../live/types";

const patterns:[string,RegExp][]=[
  ["Permission denied",/permission denied|operation not permitted|EACCES|not authorized/i],
  ["Missing file",/ENOENT|no such file or directory|file not found/i],
  ["Missing command",/command not found|not recognized as (?:an|the) command/i],
  ["Timeout",/timed? out|timeout|deadline exceeded/i],
  ["Rate limit",/rate limit|too many requests|HTTP 429/i],
  ["Storage pressure",/ENOSPC|no space left/i],
  ["Connection",/ECONN(?:REFUSED|RESET)|network is unreachable|could not resolve host/i],
  ["Test failure",/assertionerror|tests? failed|failed tests?|not ok \d+/i],
  ["Type or syntax",/syntaxerror|typeerror|error TS\d+/i],
];
export function errorFamily(text:string) {
  return patterns.find(([,test])=>test.test(text))?.[0] ?? "Other error";
}
export type Observation={
  turn:number; at:number|null; kind:string; tool:string|null; callTurn:number|null;
  duration:number|null; family:string|null; origin:string|null; repeatOf:number|null;
  prompt:number|null; bytes:number;
};
type Pending={turn:number;key?:string;repeatOf?:number;prompt:number|null;name:string};
export class TranscriptMiner {
  private pending=new Map<string,Pending|null>();
  private failures=new Map<string,number>();
  private prompt:number|null=null;
  private turn=0;
  inherited=0;
  observe(e:LiveTranscriptTurn):Observation|null {
    const turn=++this.turn;
    if (e.inherited) {this.inherited++;return null;}
    const tool=e.tool;
    const displayName=tool && /^[\w.:-]{1,100}$/.test(tool.name) ? tool.name : "Other tool";
    const row:Observation={turn,at:e.at ?? null,kind:e.role ?? "meta",tool:tool ? displayName : null,
      callTurn:null,duration:null,family:null,origin:null,repeatOf:null,prompt:this.prompt,bytes:Buffer.byteLength(e.preview)};
    if (e.role==="user" && !tool) {
      this.failures.clear();
      this.prompt=turn;
      row.prompt=turn;
    }
    if (!tool) {
      if (e.reasoning) row.kind="reasoning";
      else if (/compact/i.test(e.subtype ?? e.type)) row.kind="compaction";
      return row;
    }
    row.kind=tool.phase;
    const id=tool.callId;
    if (tool.phase==="call") {
      if (!id || (this.pending.size>=512 && !this.pending.has(id))) return row;
      if (this.pending.has(id)) {this.pending.set(id,null);return row;}
      const key=e.preview.trim() && tool.name!=="Tool" ? createHash("sha256").update(JSON.stringify([tool.name,e.preview])).digest("hex") : undefined;
      const previous=key ? this.failures.get(key) : undefined;
      if (key) this.failures.delete(key);
      const repeatOf=previous && turn-previous<=50 ? previous : undefined;
      this.pending.set(id,{turn,key,repeatOf,prompt:this.prompt,name:tool.name});
      row.repeatOf=repeatOf ?? null;
      return row;
    }
    const call=id ? this.pending.get(id) : undefined;
    if (id) this.pending.delete(id);
    if (call && call.name===tool.name) {
      row.callTurn=call.turn;
      row.repeatOf=call.repeatOf ?? null;
      row.prompt=call.prompt;
      if (Number.isFinite(tool.durationMs) && tool.durationMs!>=0) row.duration=tool.durationMs!;
      if (e.severity==="error" && call.key && this.prompt===call.prompt) {
        if (this.failures.size>=128) this.failures.delete(this.failures.keys().next().value!);
        this.failures.set(call.key,turn);
      }
    }
    row.origin=tool.statusSource ?? "unknown";
    if (e.severity==="error") row.family=errorFamily(e.preview);
    return row;
  }
}
