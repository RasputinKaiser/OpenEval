"use client";
import {useState} from "react";
import {seal,unseal} from "@/lib/atlas/portable";
import {useShelf,Bookmark} from "./Shelf";
import {RecordCard} from "./Graph";
import type {AtlasReport} from "@/lib/atlas/query";
import styles from "./atlas.module.css";

export function Portable(){
  const {items,merge}=useShelf();
  const [message,show]=useState("");
  const [password,set]=useState("");
  const [pending,busy]=useState(false);
  async function transfer(file?:File){
    busy(true);show("");
    try{
      if(file){
        const count=merge(await unseal(file,password));
        show("Imported "+count+" new entries. Existing entries kept.");
      }else{
        const url=URL.createObjectURL(await seal(items,password));
        const a=document.createElement("a");a.href=url;a.download="openeval-shelf.oeshelf";a.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);show("Encrypted export prepared.");
      }
      set("");
    }catch{show("Could not transfer the shelf. Check the password, archive and browser storage.");}
    finally{busy(false);}
  }
  return <details className={styles.portable}><summary>Encrypted backup & import</summary>
    <p>Export notes and bookmark references with a passphrase. Original transcripts stay here. Local browser notes are unencrypted. Imports add missing entries and preserve existing ones.</p>
    <div className={styles.row}>
      <input type="password" autoComplete="new-password" aria-label="Backup passphrase" placeholder="At least 12 characters" value={password} onChange={e=>set(e.target.value)}/>
      <button disabled={pending||password.length<12} onClick={()=>transfer()}>Export encrypted copy</button>
      <label>Import <input type="file" accept=".oeshelf" disabled={pending||password.length<12} onChange={e=>{const f=e.target.files?.[0];if(f)void transfer(f);e.target.value="";}}/></label>
    </div><p role="status">{message}</p>
  </details>;
}
export default function Archive({d,ids}:{d:NonNullable<AtlasReport["tree"]>;ids:string[]}){
  const {items}=useShelf();
  return <>
    {ids.map(id=>{
      const saved=items[id],turn=d.saved.find(t=>t.id===id),related=d.suggestions.find(x=>x.id===id);
      if(!saved)return null;
      return <section className={styles.archiveEntry} key={id}>
        <small>{[saved.collection,saved.tags,saved.due&&"Revisit "+saved.due].filter(Boolean).join(" · ")}</small>
        {saved.note&&<p style={{whiteSpace:"pre-wrap"}}>{saved.note}</p>}
        {turn?<RecordCard item={turn}/>:<><p>Prompt unavailable under these filters or no longer indexed.</p><Bookmark id={id}/></>}
        {related&&<details><summary>Later chat · {related.shared.join(" / ")}</summary><RecordCard item={related.next}/></details>}
      </section>;
    })}
  </>;
}
