// Import before application code in suites that need a persistent, per-process
// SQLite database. Close handles before removing the fixture tree in after().
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const root = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-test-"));
process.env.OPENEVAL_DATA_ROOT = root;
