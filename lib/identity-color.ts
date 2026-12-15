// UI identity colors, independent of rank and distinct from status semantics.
export const OPENAI_BLUE="#508df5";
export const CLAUDE_ORANGE="#d97656";
export const HEMLOCK_GREEN="#8eb889";
// Claude desktop icon, Hemlock DESIGN.md leaf, Hermes default CLI accent,
 // and Oh My Pi dark theme blue. OpenAI uses the requested blue.
const families:[RegExp,string][]=[
  [/\b(hemlock|maple)\b/,HEMLOCK_GREEN],
  [/\b(claude|anthropic|opus|sonnet|haiku|fable)\b/,CLAUDE_ORANGE],
  [/\b(openai|gpt|chatgpt|codex|o[134])\b/,OPENAI_BLUE],
  [/\b(hermes|nous)\b/,"#ffbf00"],
  [/\b(gemini|google|antigravity|gemma)\b/,"#3287ff"],
  [/\b(grok|xai|x\.ai)\b/,"#969ba6"],
  [/\b(stepfun|step)\b/,"#566df0"],
  [/\b(tencent|hunyuan)\b/,"#1685db"],
  [/\b(kimi|moonshot)\b/,"#5385ef"],
  [/\b(llama|meta)\b/,"#287df0"],
  [/\b(qwen|alibaba)\b/,"#8771f4"],
  [/\b(deepseek)\b/,"#536df1"],
  [/\b(mistral|codestral|devstral)\b/,"#f5a322"],
  [/\b(glm|zhipu|z\.ai)\b/,"#609ac8"],
  [/\b(github|copilot)\b/,"#9972df"],
  [/\b(omp|oh my pi)\b/,"#178fb9"],
  [/\b(pi|openclaw)\b/,"#e36b71"],
  [/\b(opencode|cursor)\b/,"#a0a8b3"],
  [/\bncode\b/,"#d072a7"],
  [/^(unknown|auto|other)/,"#9396a2"],
];
function hash(id:string){
  let n=0;
  for(const c of id)n=(n*31+c.charCodeAt(0))>>>0;
  return n;
}
export function identityColor(value:string){
  const id=value.toLowerCase().replaceAll("_","-");
  return families.find(([pattern])=>pattern.test(id))?.[1]??"hsl("+hash(id)%360+" 52% 61%)";
}
export function modelColor(id:string){
  const base=identityColor(id);
  if(!base.startsWith("#"))return base;
  const tone=/opus/i.test(id)?-1:/fable/i.test(id)?3:/sonnet/i.test(id)?1:/haiku/i.test(id)?-3:(hash(id.toLowerCase())%13-6)/2;
  return "#"+(base.slice(1).match(/../g)??[]).map(s=>{
    const channel=parseInt(s,16);
    const mix=tone<0?channel*(1+tone*0.065):channel+(255-channel)*tone*0.1;
    return Math.round(mix).toString(16).padStart(2,"0");
  }).join("");
}
