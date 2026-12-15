# Transcript archive

The archive stores immutable raw provider files under `<OPENEVAL_DATA_ROOT>/data/transcript-archive/v1/` when that variable is set, or `<current-directory>/data/transcript-archive/v1/` otherwise. Import is CLI-only. The CLI defaults to a dry run; add `--write` to create archive objects. Writing new captures requires macOS and a same-volume APFS clone. On other platforms a write reports unsupported capture. OpenEval never silently switches to a full copy.

Each import manifest names one provider, its exact home-relative root, and an explicit list of file paths and formats. The supported provider/root pairs are:

| Provider ID | Root below the selected home |
| --- | --- |
| `codex-cli-sessions` | `.codex/sessions` |
| `codex-cli-archived-sessions` | `.codex/archived_sessions` |
| `claude-code-projects` | `.claude/projects` |
| `claude-desktop-code-sessions` | `Library/Application Support/Claude/claude-code-sessions` |
| `claude-local-agent-mode` | `Library/Application Support/Claude/local-agent-mode-sessions` |
| `hermes-sessions` | `.hermes/sessions` |
| `hermes-state-profile-databases` | `.hermes` |
| `devin-sessions-db` | `.local/share/devin/cli` |
| `devin-acp-messages` | `Library/Application Support/Devin/User/acp-messages` |
| `chatgpt-conversations` | `Library/Application Support/com.openai.chat` |

The manifest's `root` is the expanded absolute path for that provider under the selected home (for example, `/Users/you/.codex/sessions`); listed `path` values are explicit relative file paths. The importer does not expand globs or scan unlisted files. Replace the example home below with the actual absolute home path before importing.

Complete manifest shape for one inventoried Devin sessions database:

```json
{
  "schema": "openeval.transcript-archive-input.v1",
  "provider": "devin-sessions-db",
  "root": "/Users/you/.local/share/devin/cli",
  "files": [
    {
      "path": "sessions.db",
      "format": "sqlite-bundle",
      "walPath": "sessions.db-wal",
      "shmPath": "sessions.db-shm"
    }
  ],
  "expectedInventoryCount": 1
}
```

`expectedInventoryCount` counts listed file descriptors plus exclusions, not bundle components. For any SQLite file, `path` names the main database; when its matching WAL exists, keep it in the same descriptor as `walPath` (the exact relative path `<path>-wal`). Record an observed SHM sidecar as `shmPath` (`<path>-shm`); SHM is transient metadata and is not an archived bundle component. Apply this rule to Devin `sessions.db` and every inventoried ACP database. Their `format` is `sqlite-bundle`; the parser-coverage label remains `opaque/unparsed` because Devin databases are not parsed. `format` describes the source bytes/bundle, while coverage describes parser support. Coverage is derived by the archive and is not an input-manifest field.

Use only classified candidates in the manifest. For Claude local-agent mode, every included candidate and exclusion needs its path, type, and classification evidence; do not include the full root. JSONL and JSON files are captured as raw bytes. Encrypted ChatGPT `.data` conversation objects use `format: "opaque"` with required `classificationEvidence`, for example `"Inventoried encrypted ChatGPT conversation object; preserved without parser support"`; their exact bytes are retained with `opaque/unparsed` coverage. Do not use `format: "opaque"` for a SQLite database merely because its parser is unsupported. Confirm SQLite writers are quiescent before passing `--quiescent-ack`.

Example workflow:

```sh
export OPENEVAL_DATA_ROOT=/path/to/archive-store
npm run transcript-archive:import -- --manifest /path/to/explicit-provider-manifest.json
npm run transcript-archive:import -- --manifest /path/to/explicit-provider-manifest.json --write
npm run transcript-archive:verify
npm run transcript-archive:export -- --id ta_<40-hex-id> --output /path/to/new-export.raw
```

For a SQLite bundle, add `--quiescent-ack` to the write import only after confirming that no writer has the main database or WAL open. Do not copy a live database and WAL independently. Import does not delete or alter native provider histories; keep those originals after capture.

The read-only `GET /api/collection/archive` endpoint lists archive records with `limit` (1–100) and a numeric `cursor`. Use `id` to stream a verified archived component as the full raw download; add `component=main` or `component=wal` for a SQLite bundle. Add `start` and optionally `length` to request a bounded byte range. A range is capped at 8 MiB. Reads and exports use the archive catalog and objects, so they remain available when the native source is absent. The API accepts archive IDs, never native paths, and has no import/write endpoint.

Counts describe captured files or SQLite bundles within the named manifest inventory. They do not count sessions, parsed messages, or cloud history. A parser summary, search row, or replay projection is derived data and never counts as raw transcript coverage. Opaque bytes stay explicitly unparsed.
