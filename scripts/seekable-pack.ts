import { benchmarkPack, extractPack, packFile, verifyPack } from "../lib/seekable-pack";

function main([command, file, ...args]: string[]) {
  if (file) {
    if (command === "benchmark" && !args.length) return benchmarkPack(file);
    if (command === "verify" && args.length <= 1) return verifyPack(file, args[0]);
    if (command === "pack" && args.length === 1) return packFile(file, args[0]);
    if (command === "extract") {
      if (args.length === 1) return extractPack(file, args[0]);
      if (args.length === 3) return extractPack(file, args[0], Number(args[1]), Number(args[2]));
    }
  }
  throw Error("Usage: benchmark INPUT | pack INPUT NEW_FILE | verify PACK [SOURCE] | extract PACK NEW_FILE [BYTE_OFFSET BYTE_LENGTH]");
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Pack failed");
  process.exitCode = 1;
}
