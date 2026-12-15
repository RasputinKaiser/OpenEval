import Link from "next/link";

const full = { id: "all", label: "Full report", detail: "show every section" };
const labels:Record<string,string> = {
  overview:"Overview", fidelity:"Quality", usage:"Usage", rhythm:"Rhythm",
  models:"Models", tools:"Tools", sessions:"Sessions",
};

export default function EvidenceRail({activeSection,onSelect,sections}:{
  activeSection:string;
  onSelect:(id:string)=>void;
  sections:ReadonlyArray<{id:string;label:string;description:string}>;
}){
  const tabs=[full,...sections.map(s=>({id:s.id,label:labels[s.id]??s.label,detail:s.description}))];
  return <nav className="mb-4 hidden min-w-0 max-w-full lg:sticky lg:flex report-sections" aria-label="Collection report">
    {tabs.map(tab=><button key={tab.id} title={tab.detail}
      aria-pressed={activeSection===tab.id}
      onClick={()=>onSelect(tab.id)}>{tab.label}</button>)}
    <Link href="/collection/timeline" prefetch={false}>Compare outcomes ↗</Link>
  </nav>;
}
