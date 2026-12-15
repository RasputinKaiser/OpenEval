type Day={date:string;count:number};
export function monthWindows(days:Day[]){
  const months:{key:string;fromMs:number;toMs:number;counts:number[];sessions:number;active:number}[]=[];
  for(const day of days){
    const key=day.date.slice(0,7),at=Date.parse(day.date+"T00:00:00Z");
    if(!Number.isFinite(at))continue;
    if(months.at(-1)?.key!==key)months.push({key,fromMs:at,toMs:at,counts:[],sessions:0,active:0});
    const m=months.at(-1)!;
    m.counts.push(day.count);
    m.toMs=at+86400000;
    m.sessions+=day.count;
    if(day.count>0)m.active++;
  }
  return months.map(m=>{
    const date=new Date(m.fromMs);
    const first=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1);
    const next=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);
    return {...m,partial:m.fromMs!==first||m.toMs!==next};
  });
}
