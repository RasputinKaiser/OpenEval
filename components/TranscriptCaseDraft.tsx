"use client";
import {useState} from "react";
import {transcriptCase} from "@/lib/transcript-case";

export default function TranscriptCaseDraft({prompts}:{prompts:string[]}) {
  const [name,setName]=useState("");
  const [prompt,setPrompt]=useState(prompts[0] ?? "");
  const [expected,setExpected]=useState("");
  const draft=transcriptCase(name,prompt,expected);
  const preview=JSON.stringify(draft,null,2);
  const field="block w-full mt-1 bg-bg border border-bd rounded-md p-2 text-sm";
  function download() {
    if (!draft) return;
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([preview+"\n"],{type:"application/json"}));
    a.download=draft.id+".case.json";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  return <details className="mb-4 border-y border-bd-subtle text-sm">
    <summary className="cursor-pointer py-3 text-accent-soft">Create evaluation case from this window</summary>
    <div className="grid md:grid-cols-2 gap-4 pb-4">
      <div className="space-y-3">
        <p className="text-fg-muted text-xs">Start with a recorded excerpt. Review for truncation, sensitive details and missing context before saving.</p>
        <label className="block">Case name<input className={field} value={name} maxLength={120} onChange={e=>setName(e.target.value)}/></label>
        {prompts.length>1 && <label className="block">Use a different excerpt<select className={field} defaultValue="0" onChange={e=>setPrompt(prompts[Number(e.target.value)])}>{prompts.map((text,i)=><option key={i} value={i}>#{i+1} · {text.slice(0,55)}</option>)}</select></label>}
        <label className="block">Prompt<textarea className={field} rows={5} value={prompt} maxLength={16000} onChange={e=>setPrompt(e.target.value)}/></label>
        <label className="block">Required phrase in the final answer<input value={expected} maxLength={300} className={field} onChange={e=>setExpected(e.target.value)}/></label>
      </div>
      <div><h3 className="font-medium">Local case preview</h3>
        <pre className="whitespace-pre-wrap break-words max-h-80 overflow-auto my-2 text-xs bg-bg p-3">{draft ? preview : "Enter a name, prompt and required phrase to preview the case."}</pre>
        <button type="button" onClick={download} disabled={!draft} className="min-h-11 rounded-md px-4 border border-bd text-accent-soft disabled:opacity-50">Download case JSON</button>
        <p className="mt-2 text-xs text-fg-muted">Review the literal phrase check before adding to cases/reasoning. Downloading runs no tools.</p>
      </div>
    </div>
  </details>;
}
