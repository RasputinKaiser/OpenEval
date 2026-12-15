import type {AllSourcesResult,CollectedSession} from "./aggregate";
import {availableSessionCost} from "../live/util";

export function snapshotInventory(rows:CollectedSession[],sources:AllSourcesResult["sources"]|undefined,legacy:boolean){
  const inventory=sources?.filter(s=>legacy||s.id.toLowerCase()!=="ncode");
  const totals={
    totalParsedSessions:rows.length,totalArchivedSessions:0,totalSubagentSessions:0,
    totalInputTokens:0,totalOutputTokens:0,totalCacheReadTokens:0,totalCacheCreateTokens:0,
    totalToolCalls:0,totalToolErrors:0,totalCostUsd:0,totalPricedSessions:0,anyEstimatedCost:false,
  };
  for(const row of rows){
    if(row.archived)totals.totalArchivedSessions++;
    if(row.isSubagent||row.parentSessionId)totals.totalSubagentSessions++;
    totals.totalInputTokens+=row.inputTokens||0;
    totals.totalOutputTokens+=row.outputTokens||0;
    totals.totalCacheReadTokens+=row.cacheReadTokens||0;
    totals.totalCacheCreateTokens+=row.cacheCreateTokens||0;
    totals.totalToolCalls+=row.toolCalls||0;
    totals.totalToolErrors+=row.toolErrors||0;
    const cost=availableSessionCost(row);
    if(cost!==null){
      totals.totalPricedSessions++;
      totals.totalCostUsd+=cost;
      if(row.metricSources.cost==="inferred")totals.anyEstimatedCost=true;
    }
  }
  return {...totals,files:inventory&&{
    known:inventory.length,present:inventory.filter(s=>s.status==="present").length,
    count:inventory.reduce((sum,s)=>sum+s.filesFound,0)
  }};
}
