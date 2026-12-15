import type Database from "better-sqlite3";
import type {LiveTranscriptTurn} from "../live/types";
import type {Observation} from "./signals";

// A tool response can precede its call in the serialized stream. Only
// reconcile when both IDs are unique in this session. Never synthesize time.
export class ReversePairs {
  private ids=new Map<string,{call:number;result:number;name:string;resultName:string}>();
  private overflow=false;
  observe(event:LiveTranscriptTurn,signal:Observation) {
    const tool=event.tool;
    if (!tool?.callId || this.overflow) return;
    if (this.ids.size>=100000 || tool.callId.length>1024) {
      this.ids.clear();this.overflow=true;return;
    }
    const item=this.ids.get(tool.callId) ?? {call:0,result:0,name:"",resultName:""};
    if (tool.phase==="call") {
      item.call=item.call ? -1 : signal.turn;
      item.name=signal.tool ?? "";
    } else {
      item.result=item.result || signal.callTurn ? -1 : signal.turn;
      item.resultName=signal.tool ?? "";
    }
    this.ids.set(tool.callId,item);
  }
  *pairs() {
    for (const item of this.ids.values()) {
      if (item.result<=0 || item.call<=item.result) continue;
      if (item.resultName!=="Tool" && item.resultName!==item.name) continue;
      yield {turn:item.result,later:item.call,name:item.name};
    }
  }
  save(db:Database.Database,track:number|bigint) {
    if(this.overflow) return;
    const insert=db.prepare("INSERT INTO reverse_pairs VALUES(?,?,?,?)");
    for(const p of this.pairs()) insert.run(track,p.turn,p.later,p.name);
    db.prepare("INSERT OR REPLACE INTO reconciliation VALUES(?)").run(track);
  }
}
export function needsReconciliation(db:Database.Database,source:string,session:string) {
  return Boolean(db.prepare(`SELECT 1 FROM tracks t LEFT JOIN reconciliation c ON c.track=t.id
    WHERE t.source=? AND t.session=? AND c.track IS NULL AND EXISTS
    (SELECT 1 FROM signals s WHERE s.track=t.id AND s.kind='result' AND s.callTurn IS NULL)`).get(source,session));
}
