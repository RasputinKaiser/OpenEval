// Provider-specific shape hints are kept out of recorded tool names, call
// links, duration measurements and cross-harness performance comparisons.
export function operationHint(record:unknown,callId:string|undefined) {
  if (!callId || !record || typeof record!=="object") return null;
  const obj=record as {message?:{content?:unknown};toolUseResult?:unknown};
  const blocks=obj.message?.content;
  if (!Array.isArray(blocks)) return null;
  const results=blocks.filter(b=>b?.type==="tool_result");
  if (results.length!==1 || results[0].tool_use_id!==callId) return null;
  const data=obj.toolUseResult;
  if (!data || typeof data!=="object" || Array.isArray(data)) return null;
  const has=(...keys:string[])=>keys.every(k=>Object.hasOwn(data,k));
  if (has("oldString","newString","filePath","structuredPatch")) return "Edit file";
  if (has("filePath","content","structuredPatch","originalFile")) return "Write file";
  if (has("type","file") && "file" in data && data.file && typeof data.file==="object") return "Read file";
  if (has("stdout","stderr","interrupted")) return "Shell";
  if (has("numFiles","filenames","mode")) return "Search files";
  return null;
}
