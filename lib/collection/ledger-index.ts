import Database from "better-sqlite3";
import type {LiveSession,LiveTranscriptTurn} from "../live/types";
import {redactDisplay} from "../redaction";
import {syncLedgerDocument,removeLedgerDocument} from "../live-cache";
import {storageCapacity} from "../storage-capacity";
export const ledgerKey=(source:string,session:string)=>"ledger:"+JSON.stringify([source,session]);

// Resolve by storage format. A personal harness may share a schema without
// sharing a source id. Indexing, opening and seeking use the same visibility rule.
function visibleIds(format: string) {
  if (format === "opencode-sqlite") return "SELECT id FROM session";
  if (format === "hermes-sqlite") return "SELECT id FROM sessions WHERE hidden=0";
  throw Error("Unsupported ledger format");
}

export function ledgerSessions(db: Database.Database, format: string) {
  return db.prepare(visibleIds(format)).iterate() as Iterable<{ id: string }>;
}

export function visibleLedgerSession(file: string, session: string, format: string) {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 500 });
    try {
      return Boolean(db.prepare(`SELECT 1 FROM (${visibleIds(format)}) WHERE id=?`).get(session));
    } finally { db.close(); }
  } catch { return false; }
}

export function ledgerDocument(source:string,s:LiveSession,turns:LiveTranscriptTurn[],revision:string){
  const clean=(text:string)=>redactDisplay(text,{secrets:true});
  let userText="",assistantText="";
  for(const turn of turns){
    if(turn.inherited || turn.reasoning || turn.role==="meta")continue;
    const text=clean((turn.tool?.name??"")+" "+turn.preview).trim()+"\n";
    if(turn.role==="user"&&!turn.tool)userText+=text;
    else assistantText+=text;
    // Keep opening and recent excerpts even for very large sessions.
    if(userText.length>32000)userText=userText.slice(0,8000)+"\n…\n"+userText.slice(-8000);
    if(assistantText.length>32000)assistantText=assistantText.slice(0,8000)+"\n…\n"+assistantText.slice(-8000);
  }
  const doc={sourceId:source,file:ledgerKey(source,s.sessionId),project:clean(s.project),title:clean(s.displayTitle||userText.slice(0,120)),at:s.lastEventAt||s.startedAt||0,userText,assistantText};
  const metadata={sessionId:s.sessionId,startedAt:s.startedAt,model:s.model,toolErrors:s.toolErrors,isError:s.isError};
  if(storageCapacity()?.low)throw Error("Insufficient disk reserve for ledger search");
  if(!syncLedgerDocument(doc,metadata,revision))throw Error("Could not update ledger search");
}
export function removeLedger(source:string,session:string){
  removeLedgerDocument(ledgerKey(source,session));
}
