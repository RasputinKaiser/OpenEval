const MiB=1024**2;
type Bank="archive"|"live"|"tail";
export type ReaderUsage={
  fragmentReused?:number;fragmentRescored?:number;rankRestores?:number;rankWrites?:number;heap:number;buffers:number;archive:number;live:number;tail:number;filters:number;answers:number;
  constrained:boolean;elapsed:number;warm:boolean;reused?:number;rebuilt?:number
};
let pressure=false;
export function memoryPressure(rss=process.memoryUsage.rss()){
  pressure=rss>(pressure?512:640)*MiB;
  return pressure;
}
export function readerBudget(rss:number,previous:boolean,active:Bank|"combined"|undefined){
  // Hysteresis avoids repeatedly evicting and restoring a hot index.
  const constrained=rss>(previous?512:640)*MiB;
  const cap=constrained?32:68;
  const priority:Record<Bank,number>={archive:0,live:0,tail:0};
  if(active==="combined")Object.assign(priority,{live:26,tail:6});
  else if(active)priority[active]=32;
  else if(!constrained)Object.assign(priority,{live:30,archive:32,tail:6});
  const spare=cap-priority.archive-priority.live-priority.tail;
  const inactive=(Object.keys(priority) as Bank[]).filter(k=>!priority[k]);
  for(const k of inactive)priority[k]=Math.min(k==="tail"?6:32,Math.floor(spare/inactive.length));
  return {constrained,archive:priority.archive*MiB,live:priority.live*MiB,tail:priority.tail*MiB,
    filters:(constrained?20:32)*MiB};
}
const host=globalThis as typeof globalThis & {oeReaderUsage?:{atlas?:ReaderUsage;telemetry?:number}};
export function readerUsage(){return host.oeReaderUsage??={};}
