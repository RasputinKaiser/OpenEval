import { browserList } from "./browser-list";
import { z } from "zod";
export const workspaceLink = z.string().max(16000).refine(value=>{
  if(value.startsWith("/investigate#"))return true;
  if(!/^\/(?:collection|telemetry|passages|chronicle|inventions|lab|atlas|museum|studio|research)(?:[?#]|$)/.test(value))return false;
  try{
    const url=new URL(value,"http://local");
    return url.origin==="http://local"&&!url.searchParams.has("snapshot")&&!url.searchParams.has("generation");
  }catch{return false;}
});
const link=workspaceLink;
const schema = z
  .array(
    z.object({
      id: z.string().uuid(),
      name: z.string().min(1).max(100),
      notes: z.string().max(12000),
      at: z.number(),
      points: z
        .array(z.object({ href: link, label: z.string().max(256) }))
        .max(40),
    }),
  )
  .max(60);
export type Workspace = z.infer<typeof schema>[number];
const key = "oe.workspaces.v1";
const saved = browserList(key, schema.parse, "oe-workspaces");
export const { read: workspaces, useRows: useWorkspaces } = saved;
export function updateWorkspace(item: Workspace, previous?: number) {
  const rows = workspaces(),
    current = rows.find((x) => x.id === item.id);
  if (current?.at !== previous)
    throw Error(
      "This workspace changed in another tab. Reopen it before saving.",
    );
  return saved.write([item, ...rows.filter((x) => x.id !== item.id)]);
}
