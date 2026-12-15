import {redactDisplay} from "./redaction";

export function transcriptCase(name:string,prompt:string,expected:string) {
  const clean=(text:string)=>redactDisplay(text.trim(),{secrets:true});
  const title=clean(name);
  const literal=clean(expected);
  const instruction=clean(prompt);
  if (!title || !instruction || !literal) return null;
  return {
    id:"history-"+(title.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,64).replace(/^-|-$/g,"") || "draft"),
    category:"reasoning", name:title, tags:["history"], prompt:instruction,
    setup:{type:"none"},runner:{max_turns:3,timeout_seconds:60,permission_mode:"default"},
    graders:[{type:"regex_match",pattern:literal.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),source:"final_text"}],
    pass_threshold:1,
  };
}
