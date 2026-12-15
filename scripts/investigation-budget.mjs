import fs from "node:fs";
import path from "node:path";

// Compare like workloads only. A single slow request is reported separately
// from sustained latency, and no query, link or transcript leaves the process.
export function regressions(row,history){
  const peers=history.filter(p=>p.version===row.version&&p.rounds===row.rounds&&
    Math.abs(p.population-row.population)<=row.population*.15&&p.transcripts>0).slice(-5);
  const errors=[];
  if(!row.transcripts)errors.push("No live transcript was checked");
  const sizes=peers.map(p=>p.indexMiB).filter(Number.isFinite).sort((a,b)=>a-b);
  if(!Number.isFinite(row.indexMiB))errors.push("Missing index size");
  else if(sizes.length>=3&&row.indexMiB>sizes[Math.floor(sizes.length/2)]*1.3+32)errors.push("Index grew by over 30% plus 32 MiB");
  const limits={peakMiB:1024,endingMiB:900,collectionP95:120,telemetryP95:180,transcriptP95:450,
    semanticP95:1800,projectsP95:1800,semanticFirst:4500,projectsFirst:4500};
  for(const [key,max] of Object.entries(limits)){
    const values=peers.map(p=>p[key]).filter(Number.isFinite).sort((a,b)=>a-b);
    const base=values[Math.floor(values.length/2)];
    const bound=values.length>=3?Math.min(max,Math.max(base*1.6,base+max*.15)):max;
    if(!Number.isFinite(row[key])||row[key]>bound)errors.push(key+" "+row[key]+" exceeds "+Math.round(bound));
  }
  return errors;
}
export function record(row){
  const dir=path.resolve(process.env.OPENEVAL_DATA_ROOT||".","data");
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,"investigation-benchmarks.json");
  const history=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):[];
  const errors=regressions(row,history.filter(p=>p.passed));
  const temp=file+"."+process.pid;
  fs.writeFileSync(temp,JSON.stringify([...history.slice(-49),{...row,passed:!errors.length}]),{flag:"wx",mode:0o600});
  fs.renameSync(temp,file);
  return errors;
}
