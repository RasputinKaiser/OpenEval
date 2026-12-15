// Keep private searches in fragments. Only forward fields understood by the
// target view. Never put the transcript path in a project link.
export function workspaceHref(path: string, target: string, hash: string) {
  if (path === target) return target + hash;
  const raw = hash.replace(/^#/, "");
  const params = new URLSearchParams(raw.includes("?") && !raw.split("?")[0].includes("=") ? raw.slice(raw.indexOf("?")+1) : raw);
  const id = raw.match(/^(?:biography|projects)\/([a-f0-9]{20})$/)?.[1] ?? params.get("group") ?? "";
  if (/^[a-f0-9]{20}$/.test(id)) {
    const routes: Record<string,string> = {
      "/atlas":"biography/"+id, "/research":"time?group="+id,
      "/museum":"projects/"+id, "/studio":"history?group="+id,
    };
    if(routes[target]) return target+"#"+routes[target];
  }
  if(path==="/investigate"){
    const lens = new Map([["/inventions","rebuild"],["/chronicle","replay"],["/lab","git"]]).get(target);
    const q=new URLSearchParams();
    for(const key of ["group","repoId","feature","asOf","rev","fileRef","line"]) {
      const value=params.get(key);
      if(value)q.set(key,value);
    }
    if(lens && q.size)return target+"#"+lens+"?"+q;
  }
  if((path==="/passages" && target==="/search") || (path==="/search"&&target==="/passages")){
    const q=new URLSearchParams();
    const text=params.get("q");
    if(text)q.set("q",text.slice(0,160));
    return q.size?target+"#"+q:target;
  }
  return target;
}
