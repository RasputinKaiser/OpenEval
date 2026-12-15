import {cachedMining} from "../lib/mining/precompute";
for (const view of ["errors","patterns","quality","operations","gaps","lab","repetition"]) {
  const start=performance.now();
  const result=cachedMining({view});
  if(!result) throw Error("Run mine:history or mine:hermes first");
  console.log(view,Math.round(performance.now()-start),"ms");
}
