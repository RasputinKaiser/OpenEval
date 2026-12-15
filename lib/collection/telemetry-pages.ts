import type {SnapshotRead,CollectionSnapshotValue} from "./snapshot-service";
type Snapshot=SnapshotRead<CollectionSnapshotValue>;

// Keep ordinary pagination cheap. A small separate LRU lets active
// investigations coexist across background updates and multiple tabs.
// Snapshots share unchanged journal rows. Never substitute a newer generation.
export class TelemetryPages {
  private readonly pinned=new Map<number,{value:Snapshot;until:number}>();
  private readonly pages=new Map<number,Snapshot>();

  private expire(now:number){
    for(const [key,p] of this.pinned)if(p.until<=now)this.pinned.delete(key);
  }

  pin(value:Snapshot,now=Date.now()){
    if(value.value.aggregate.partial||value.refreshError)return false;
    this.expire(now);
    this.pinned.delete(value.generatedAtMs);
    this.pinned.set(value.generatedAtMs,{value,until:now+30*60_000});
    while(this.pinned.size>3)this.pinned.delete(this.pinned.keys().next().value!);
    return true;
  }

  remember(snapshot:Snapshot){
    this.expire(Date.now());
    if(snapshot.value.aggregate.partial||snapshot.refreshError)return;
    this.pages.set(snapshot.generatedAtMs,snapshot);
    while(this.pages.size>2)this.pages.delete(this.pages.keys().next().value!);
  }

  find(generation:number,now=Date.now()){
    this.expire(now);
    const pinned=this.pinned.get(generation);
    if(pinned){
      this.pinned.delete(generation);
      this.pinned.set(generation,pinned);
      return pinned.value;
    }
    if(now-generation>300000){this.pages.delete(generation);return;}
    return this.pages.get(generation);
  }
}
