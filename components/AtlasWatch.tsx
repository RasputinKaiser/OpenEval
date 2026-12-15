"use client";
import {useEffect} from "react";
export default function AtlasWatch(){
  useEffect(()=>{
    const timer=setTimeout(()=>{void fetch("/api/atlas",{cache:"no-store"}).catch(()=>{});},3000);
    return ()=>clearTimeout(timer);
  },[]);
  return null;
}
