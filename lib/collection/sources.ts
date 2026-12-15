import path from "node:path";
import { listAdapters } from "../adapters/registry";
import type { CollectionSourceSpec, LiveTraceFormat } from "../live";
import {eventFields} from "../live/event-formats";
import {hemlockFields} from "../live/hemlock";
import type { FieldMapping } from "../adapters/generic";

/**
 * A known place agent transcripts live on disk. This is deliberately decoupled
 * from runnable harness adapters: you may have Cursor or Cline transcripts on
 * this machine without OpenEval being able to *run* those tools.
 *
 * `parseable: false` means "we can detect the files but don't yet have a parser
 * for their format" (JSON arrays, SQLite, markdown). Discovery still reports
 * their presence and counts — it just never emits (potentially wrong) metrics
 * for them. Accuracy over breadth.
 */
export interface CollectionSourceDef {
  id: string;
  label: string;
  roots: string[]; // may use ~; platform variants are fine (absent roots are ignored)
  format: LiveTraceFormat;
  fields?: FieldMapping;
  inferredModel?: string;
  parseable: boolean;
  /** File extensions to count for detect-only sources (parseable === false). */
  detectExts?: string[];
  /** Exact basenames to count for detect-only sources (parseable === false). */
  detectNames?: string[];
  note?: string;
}

/**
 * Curated catalog of known collection-only harnesses (not runnable here).
 * This is DATA — adding a harness is a new entry, not new code. Paths are
 * best-effort defaults; a root that doesn't exist is simply reported absent.
 */
export const KNOWN_COLLECTION_SOURCES: CollectionSourceDef[] = [
  {id:"kimi-code",label:"Kimi Code",roots:[process.env.KIMI_CODE_HOME?path.join(process.env.KIMI_CODE_HOME,"sessions"):"~/.kimi-code/sessions","~/.kimi/sessions"],format:"kimi-wire",fields:eventFields("kimi-wire"),parseable:true,note:"Conversation and tool events from wire.jsonl. Request mirrors excluded."},
  {id:"deepseek-harness",label:"DeepSeek Harness",roots:process.env.OPENEVAL_DEEPSEEK_ROOT?[process.env.OPENEVAL_DEEPSEEK_ROOT]:[],format:"deepseek-jsonl",fields:eventFields("deepseek-jsonl"),parseable:true,note:"Plaintext v3 logs under OPENEVAL_DEEPSEEK_ROOT."},
  {id:"grok-exports",label:"Grok exports",roots:["~/.grok/exports"],format:"grok-markdown",fields:eventFields("grok-markdown"),parseable:true,note:"Exported Markdown. No structured usage."},
  {id:"zcode",label:"ZCode",roots:["~/.zcode/cli/db"],format:"opencode-sqlite",parseable:true,note:"Compatible session, message and part databases."},
  {
    id:"pi",label:"Pi",roots:["~/.pi/agent/sessions"],format:"jsonl-dir",fields:eventFields("pi"),parseable:true,
    note:"Pi session entries in recorded order, including alternate branches.",
  },
  {
    id:"omp",label:"Oh My Pi",roots:["~/.omp/agent/sessions"],format:"jsonl-dir",fields:eventFields("pi"),parseable:true,
    note:"Oh My Pi JSONL sessions, including inline tool calls and results.",
  },
  {
    id:"copilot-cli",label:"GitHub Copilot CLI",roots:["~/.copilot/session-state"],format:"jsonl-dir",fields:eventFields("copilot"),parseable:true,
    note:"Session event logs. Final messages and tool events only. Deltas are excluded.",
  },
  {
    id:"antigravity",label:"Google Antigravity",roots:["~/.gemini/antigravity/conversations","~/.gemini/antigravity-ide/conversations"],format:"jsonl-dir",parseable:false,detectExts:[".pb"],
    note:"Conversation containers only. No protobuf messages or usage inferred.",
  },
  {
    id:"openclaw",label:"OpenClaw",roots:["~/.openclaw/agents"],format:"jsonl-dir",parseable:false,detectNames:["openclaw-agent.sqlite","sessions.json"],
    note:"Agent ledgers and historical indexes. Counts are files, not sessions.",
  },
  {
    id: "hemlock",
    label: "Hemlock",
    roots: ["~/Library/Application Support/Hemlock/threads/conversations"],
    format: "jsonl-dir", fields: hemlockFields, parseable: true,
    note: "Hemlock conversation threads. Provider settings, task checkpoints and training examples are separate.",
  },
  {
    id: "hermes",
    label: "Hermes Agent",
    roots: ["~/.hermes"],
    format: "hermes-sqlite",
    parseable: true,
    note: "Hermes (hermes.app / Hermes Agent) — state.db session ledger with per-model token usage; the session_*.json subset records no usage.",
  },
  {
    id: "atomic-chat",
    label: "Atomic Chat",
    roots: ["~/Library/Application Support/Atomic Chat/data/threads"],
    format: "jsonl-dir",
    // Without a field mapping the generic parser yields metric-less sessions
    // that still inflate counts/model rows — detect-only until a mapping lands.
    parseable: false,
    detectExts: [".jsonl"],
    note: "Atomic Chat threads (messages.jsonl).",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    roots: ["~/.cache/lm-studio/conversations", "~/.lmstudio/conversations"],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".conversation.json"],
    note: "LM Studio chats (versioned single-JSON conversations).",
  },
  {
    id: "ollama",
    label: "Ollama",
    roots: ["~/Library/Application Support/Ollama"],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".sqlite"],
    note: "Ollama app chat DB (SQLite); the CLI keeps no local chat transcripts.",
  },
  {
    id: "chatgpt-app",
    label: "ChatGPT.app (incl. Codex.app)",
    roots: ["~/Library/Application Support/com.openai.chat"],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".data"],
    note: "ChatGPT desktop (Codex.app merged into it) — encrypted .data conversation cache; CLI sessions still land in ~/.codex/sessions.",
  },
  {
    id: "grok",
    label: "Grok CLI",
    roots: ["~/.grok/sessions"],
    format: "jsonl-dir",
    parseable: false,
    detectNames: ["chat_history.jsonl"],
    note: "Grok chat histories only. System and synthetic setup messages do not establish user activity.",
  },
  {
    id: "goose",
    label: "Goose",
    roots: ["~/.local/share/goose/sessions"],
    format: "jsonl-dir",
    parseable: true,
    note: "Block Goose CLI JSONL sessions (best-effort field inference).",
  },
  {
    id: "opencode",
    label: "OpenCode",
    roots: ["~/.local/share/opencode"],
    format: "opencode-sqlite",
    parseable: true,
    note: "OpenCode SQLite sessions, including tool parts and reasoning. Legacy loose JSON is excluded.",
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    roots: ["~/.gemini/tmp"],
    format: "jsonl-dir",
    parseable: false,
    detectNames: ["logs.json"],
    note: "Gemini CLI per-project logs.json inventory under ~/.gemini/tmp.",
  },
  {
    id: "continue",
    label: "Continue",
    roots: ["~/.continue/sessions"],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".json"],
    note: "Continue session JSON.",
  },
  {
    id: "cline",
    label: "Cline",
    roots: [
      "~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/tasks",
      "~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/tasks",
      "~/AppData/Roaming/Code/User/globalStorage/saoudrizwan.claude-dev/tasks",
    ],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".json"],
    note: "Cline VS Code task history (api_conversation_history.json).",
  },
  {
    id: "cursor",
    label: "Cursor",
    roots: [
      "~/Library/Application Support/Cursor/User/globalStorage",
      "~/.config/Cursor/User/globalStorage",
      "~/AppData/Roaming/Cursor/User/globalStorage",
    ],
    format: "jsonl-dir",
    parseable: false,
    detectExts: [".vscdb", ".sqlite"],
    note: "Cursor stores chats in a SQLite state DB.",
  },
];

let testSourceDefs: CollectionSourceDef[] | null = null;

/**
 * Route tests replace the machine catalog with a hermetic temp-root catalog.
 * This is intentionally a narrow test seam: production callers always use the
 * adapter/curated catalog above.
 */
export function _setCollectionSourceDefsForTest(defs: CollectionSourceDef[] | null): void {
  testSourceDefs = defs;
}

/** Runnable harnesses that declare a liveTrace also contribute a source. */
export function collectionSourcesFromAdapters(): CollectionSourceDef[] {
  const out: CollectionSourceDef[] = [];
  for (const adapter of listAdapters()) {
    const lt = adapter.descriptor.liveTrace;
    if (!lt) continue;
    out.push({
      id: adapter.id,
      label: adapter.label,
      roots: lt.roots,
      format: (lt.format ?? "jsonl-dir") as LiveTraceFormat,
      fields: lt.fields ?? (lt.format === "jsonl-dir" || !lt.format ? adapter.descriptor.fields : undefined),
      inferredModel: lt.inferredModel,
      parseable: true,
    });
  }
  return out;
}

/**
 * All known collection sources: runnable-harness liveTraces first (authoritative
 * — they carry exact field mappings), then curated collection-only entries whose
 * first root isn't already claimed by an adapter.
 */
export function allCollectionSources(): CollectionSourceDef[] {
  if (testSourceDefs) return testSourceDefs;
  const adapters = collectionSourcesFromAdapters();
  const claimed = new Set(adapters.flatMap((s) => s.roots.map((r) => r.replace(/\/+$/, ""))));
  const extras = KNOWN_COLLECTION_SOURCES.filter(
    (s) => !s.roots.some((r) => claimed.has(r.replace(/\/+$/, ""))),
  );
  return [...adapters, ...extras];
}

/** Convert a def into the spec that live.ts's scanner consumes (parseable only). */
export function defToSpec(def: CollectionSourceDef): CollectionSourceSpec {
  return {
    id: def.id,
    label: def.label,
    roots: def.roots,
    format: def.format,
    fields: def.fields,
    inferredModel: def.inferredModel,
  };
}
