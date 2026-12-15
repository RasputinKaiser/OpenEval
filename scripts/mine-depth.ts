import {refreshDepth} from "../lib/atlas/incremental";
process.umask(0o077);
const result=refreshDepth();
console.log(result);
if(result.failed)process.exitCode=1;
