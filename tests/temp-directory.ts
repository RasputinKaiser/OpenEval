import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

// Own only the fresh directory. Register teardown before creating any files
// so a failed assertion cannot strand a corpus or Git fixture in the temp dir.
export function tempDirectory() {
  const dir = mkdtempSync(join(tmpdir(), "openeval-fixture-"));
  after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
