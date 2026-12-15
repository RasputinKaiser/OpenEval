import { catchUp } from "../lib/atlas/tails";
process.umask(0o077);
for (let i = 0; i < 32; i++) {
  const r = catchUp();
  console.log(JSON.stringify(r));
  if (r.failed) {
    process.exitCode = 1;
    break;
  }
  if (!r.pending || (!r.parsed && !r.vectors && !r.filters && !r.coordinates))
    break;
}
