"use client";
import {createContext,useContext,useEffect,useState,type ReactNode} from "react";
import {Bookmark as Mark,NotebookPen,EyeOff} from "lucide-react";
import {shelfSchema,type Entry,type Shelf} from "@/lib/atlas/portable";
import styles from "./atlas.module.css";

const key="openeval.idea-shelf.v1";
const read=()=>shelfSchema.parse(JSON.parse(localStorage.getItem(key)||"{}"));
type State={items:Shelf;ready:boolean;edit:(id:string,entry?:Entry)=>void;merge:(data:Shelf)=>number};
const Context=createContext<State>({items:{},ready:false,edit:()=>{},merge:()=>0});
export const useShelf=()=>useContext(Context);
export function ShelfProvider({children}:{children:ReactNode}){
  const [items,set]=useState<Shelf>({});
  const [ready,start]=useState(false);
  const [error,warn]=useState("");
  useEffect(()=>{
    function sync(){
      try{set(read());}
      catch{warn("Could not read this browser’s shelf.");}
      start(true);
    }
    sync();
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[]);
  function write(next:Shelf){
    localStorage.setItem(key,JSON.stringify(shelfSchema.parse(next)));set(next);warn("");
  }
  function merge(data:Shelf){
    const existing=read(),next={...data,...existing};
    write(next);
    return Object.keys(next).length-Object.keys(existing).length;
  }
  function edit(id:string,entry?:Entry){
    try{
      const next=read();
      if(entry)next[id]=entry;else delete next[id];
      if(Object.keys(next).length>2000){warn("Shelf full. Remove an entry to add another.");return;}
      write(next);
    }catch{warn("This browser could not save your change.");}
  }
  return <Context.Provider value={{items,ready,edit,merge}}>{error&&<p role="alert">{error}</p>}{children}</Context.Provider>;
}
export function Bookmark({id}:{id:string}){
  const {items,edit}=useShelf();
  const entry=items[id];
  const [open,toggle]=useState(false);
  const keep=entry?.note||entry?.tags||entry?.due||entry?.collection;
  return <div className={styles.bookmark}>
    <button onClick={()=>entry&&!entry.hidden?edit(id,keep?{...entry,hidden:true}:undefined):edit(id,{...entry,note:entry?.note??"",hidden:false})}>
      <Mark size={15} fill={entry&&!entry.hidden?"currentColor":"none"}/>
      {entry?.hidden?"Restore":entry?keep?"Archive":"Unsave":"Save to shelf"}</button>
    <button aria-expanded={open} onClick={()=>toggle(!open)}><NotebookPen size={15}/>{keep?"Edit details":"Add note"}</button>
    {!entry&&<button onClick={()=>edit(id,{hidden:true,note:""})}><EyeOff size={14}/>Dismiss</button>}
    {open&&<form onSubmit={e=>{
      e.preventDefault();const fields=new FormData(e.currentTarget);
      const text=(k:string)=>String(fields.get(k)||"").trim();
      edit(id,{hidden:false,note:text("note"),tags:text("tags"),collection:text("collection"),due:text("due")});toggle(false);
    }}>
      <textarea aria-label="Private shelf note" name="note" placeholder="What should you remember?" rows={3} maxLength={1500} defaultValue={entry?.note}/>
      <input aria-label="Collection" name="collection" maxLength={80} placeholder="Collection" defaultValue={entry?.collection}/>
      <input aria-label="Tags" name="tags" maxLength={240} placeholder="Tags, comma separated" defaultValue={entry?.tags}/>
      <label>Revisit <input name="due" type="date" defaultValue={entry?.due}/></label>
      <button className={styles.primary}>Save details</button>
    </form>}
  </div>;
}
