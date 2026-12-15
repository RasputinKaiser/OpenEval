import {isHomeRoot,collectPathUsernames,redactDisplay,redactSecrets} from "../redaction";

// Show an excerpt of the actual request. Remove transport markup and prefer
// the user's own instruction over a block of pasted context.
export function historyPreview(row:{project:string;text:string;model:string},redact=true,limit=290){
  const users=new Set<string>();
  for(const v of [row.text,row.project,row.model])collectPathUsernames(v,users);
  const clean=(v:string)=>redact?redactDisplay(v,{usernames:users,secrets:true})
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi,"[email]")
    .replace(/https?:\/\/[^\s]+/gi,"[link]"):redactSecrets(v);
  const project=redact&&isHomeRoot(row.project)?"User":clean(row.project||"").split(/[\\/]/).filter(Boolean).at(-1)||"";
  const text=clean(row.text||"").split(/(?:## My request:|<user_request>)/i).at(-1)!
    .replace(/<([a-z_]+)(?: [^>]*)?>[\s\S]*?<\/\1>/gi," ")
    .replace(/^(?:\s*#{1,6}\s*)?(?:files mentioned by the user|image attachment|distinguish instructions in attached documents|AGENTS\.md instructions).*$/gim," ")
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g," ")
    .replace(/\s+/g," ").trim();
  const clip=(n:number)=>{
    if(text.length<=n)return text;
    let clipped=text.slice(0,n).trimEnd();
    const space=clipped.lastIndexOf(" ");
    if(space>n*.7)clipped=clipped.slice(0,space);
    else if(typeof Intl.Segmenter==="function"){
      const boundary=new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(text).containing(n);
      if(boundary)clipped=text.slice(0,boundary.index);
    }else clipped=clipped.replace(/[\uD800-\uDBFF]$/,"");
    return clipped.trimEnd()+"…";
  };
  return {project:/^(?:unknown|\(unknown\)|\[redacted\]|~|\.)$/i.test(project)?"":project,
    model:/^(?:unknown|fallback|<synthetic>)$/i.test(row.model)?"":clean(row.model||""),
    excerpt:clip(limit),full:clip(1200)};
}
