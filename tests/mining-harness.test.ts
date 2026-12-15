import test from "node:test";
import assert from "node:assert/strict";
import { openMining } from "../lib/mining/store";
import { harnessReport } from "../lib/mining/harness";

test("harness comparison separates error origins, empty tracks, role mix and paired timings",()=>{
  const db=openMining(":memory:",true);
  try {
    db.exec(`INSERT INTO tracks VALUES (1,'one','private session','secret',1,1,3),
      (2,'one','empty','secret',1,1,0),(3,'two','private','secret',1,1,0);
      INSERT INTO signals(track,turn,at,kind,origin,callTurn,duration,family) VALUES
      (1,1,20,'user',NULL,NULL,NULL,NULL),(1,2,21,'call',NULL,NULL,NULL,NULL),
      (1,3,19,'result','recorded',2,0,'private error'),
      (1,4,NULL,'result','inferred',NULL,NULL,'private error'),
      (1,5,25,'result','future',NULL,NULL,NULL),
      (1,6,3600025,'meta',NULL,NULL,NULL,NULL),
      (1,8,2,'other',NULL,NULL,NULL,NULL),(3,1,9,'call',NULL,NULL,NULL,NULL)`);
    const result=harnessReport(db,["one","one","absent"]);
    assert.equal(result.length,2);
    assert.equal(result[1].counts,null);
    const r=result[0].counts!;
    assert.deepEqual([r.tracks,r.empty,r.events,r.inherited],[2,1,7,3]);
    assert.deepEqual([r.call,r.paired,r.timed,r.unmatchedResults],[1,1,1,2]);
    assert.deepEqual([r.recordedFlags,r.inferredFlags,r.unknown,r.unknownFlags],[1,1,1,0]);
    assert.deepEqual([r.semantic,r.semanticDated,r.meta,r.other],[5,4,1,1]);
    assert.deepEqual([r.adjacent,r.comparable,r.backwards,r.longGaps],[5,3,1,1]);
    assert.doesNotMatch(JSON.stringify(result),/private|secret|two/);
    assert.deepEqual(harnessReport(db,[]),[]);
  } finally {db.close();}
});
