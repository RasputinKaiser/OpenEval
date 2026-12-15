import { archiveBatch } from "../lib/atlas/retained-index";
process.umask(0o077);
const mib = Number(process.argv[2] ?? 512);
if (!Number.isInteger(mib) || mib < 1 || mib > 16384)
  throw Error("Enter a budget in MiB from 1 to 16384");
archiveBatch(mib * 1024 ** 2)
  .then((stats) => {
    console.log(stats);
    if (stats.failed) process.exitCode = 1;
  })
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
