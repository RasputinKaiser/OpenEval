import type {LiveSession,LiveTranscriptTurn} from "../live/types";
import {redactDisplay} from "../redaction";
import {syncLedgerDocument,removeLedgerDocument} from "../live-cache";
import {storageCapacity} from "../storage-capacity";
export const ledgerKey=(source:string,session:string)=>"ledger:"+JSON.stringify([source,session]);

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
