import { runTranscriptArchiveCli } from "../lib/transcript-archive";

void runTranscriptArchiveCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
