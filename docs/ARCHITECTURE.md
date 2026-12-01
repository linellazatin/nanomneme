# Nanomneme Architecture

Nanomneme is a local, deterministic memory system. `nmnm-core` owns persistence and all SQLite access; the CLI, local review UI, and harness adapters call its public interface. Its separate `@openlines/nmnm-core/logging` export observes caller-owned explicit actions. Persistence methods and context reads do not automatically emit diagnostics; the UI binds the observer for mutations and a UI-only Logslines emitter for general errors.

Core and observer nodes below represent shared runtime contracts. `nmnm-claude` ships generated copies of both from the same sources and imports those local files; other clients use the core package exports.

## Project work summary boundary

Core owns `project-summary.js` validation/rendering and the project note envelope. The CLI supplies explicit file/stdin payloads through `retainSummary`; `brief` reads eligible project summaries in one snapshot and renders a bounded historical view without model calls, persistent cache or store writes. Summary updates reuse the existing mutation body under one target-check/write lock. Ordinary records, canonical schema and general import/export remain unchanged. Claude's generated core includes the helpers through the main core entry; registry core explicitly ships their module. Opt-in `brief.enabled` delivers project briefs through existing adapter context paths. See the [contract](CORE_CLI_MANUAL.md#project-work-summaries-and-briefs).

Claude's optional `summary.autocapture.enabled` path requests a structured checkpoint inside the host's existing compaction call, then validates/saves matching output through bundled core after success. Core owns pure capture helpers and transactional receipt deduplication; the adapter owns private temporary markers, event validation, policy guidance and retain diagnostics. No transcript reader, additional inference request or new memory schema is involved. OpenCode V1/V2 append the same instructions in native compaction hooks, hold only the pending attempt in memory, and save live completed output through the Node bridge. Pi reads successful native compaction text and saves automatically when opted in, with current enablement, project location and trust rechecked before writing. Its capture authorization is independent of ordinary autoretention rules and UI availability. Core validates a distinct native format and renders historical briefs shared across adapters. Codex reports capture unavailable because supported hooks expose no completed text. Brief delivery remains independent.

The [feature overview and component matrix](../README.md#project-summaries-and-startup-briefs) describe the progression from explicit checkpoints to supported compaction capture. Both producers converge on canonical project-summary records before read-only brief selection. Codex capture remains deferred; no transcript-parser or continuation-turn fallback is implemented.

## System architecture

```mermaid
flowchart TB
  subgraph entry[Operator and agent entry points]
    CLI["nmnm CLI"]
    UI["Local browser workbench via foreground Node HTTP"]
    PI["Pi tools and /memory"]
    CLAUDE["Claude MCP tools and Node management CLI"]
    OPENCODE["OpenCode Bun plugins via Node bridge\nNode management CLI"]
    CODEX["Codex direct MCP tools and native context hooks"]
    MCP["Standalone stdio MCP server"]
    MCP_CONTEXT["On-demand memory_context"]
    CONTEXT["Adapter context hooks and read-only management"]
    ACTION["Caller-owned explicit action"]
    CALLBACK["Action callback\ntrust, input conversion, store resolution\nmemory or pin mutation, required output"]
  end

  subgraph core[Shared runtime contracts]
    API["Core persistence API\npackage or nmnm-claude generated copy"]
    LOGGER["Shared memory observer\ncore logging export or nmnm-claude generated copy\ncatalog, config, observer, sink, Logslines"]
  end

  subgraph uilogging[UI package general-error logging]
    UIERROR["UI ui-logging-runtime.generated.js\nshared config and sink, Logslines emitter\nui.error only"]
  end

  subgraph persistence[Local durable state]
    PROJECT["Project memory.db\n&lt;cwd&gt;/.nanomneme/"]
    GLOBAL["Global memory.db\n~/.local/share/nanomneme/"]
    CUSTOM["Custom database\nexplicit core path, CLI --db, or UI selection"]
    PINS["Pi, Claude, OpenCode pin files\nadapter-owned JSON"]
    JSONL["~/.local/share/nanomneme/logs/\n&lt;component&gt;.jsonl"]
  end

  subgraph configuration[Configuration]
    LOGGING["Shared config.jsonc\nuser-level adapter logging overrides"]
    MCP_SETTINGS["Standalone user and project JSONC"]
    SETTINGS["Pi, Claude, Codex, OpenCode context settings\nproject and user nmnm.jsonc"]
  end

  subgraph build[Checked-in runtime build]
    SHARED["shared/logger/\none maintained Nanomneme implementation"]
    EXTERNAL["external/logslines/\npinned source, schema, provenance"]
    UISOURCE["UI src/ui-logger.js\nbuild-only general-error source"]
    CORESOURCE["packages/nmnm-core/src/index.js\nnmnm-claude core input"]
    BUNDLE["scripts/build-logger.js\nfour generated runtimes"]
  end

  UI -->|unobserved successful reads| API
  UI -->|mutations| ACTION
  UI -->|general errors, excluding observed mutation errors| UIERROR
  UIERROR -->|one failed record when enabled| JSONL
  LOGGING -.->|shared default only| UIERROR
  CLI -->|terminal memory commands| ACTION
  CLI -->|ui subcommand| UI
  PI --> ACTION
  CLAUDE --> ACTION
  OPENCODE --> ACTION
  CODEX --> ACTION
  MCP -->|four memory operations| ACTION
  MCP --> MCP_CONTEXT
  MCP_SETTINGS -.-> MCP_CONTEXT
  MCP_CONTEXT -->|read-only previews and brief| API
  ACTION -->|run around complete action| LOGGER
  LOGGER -->|execute callback exactly once| CALLBACK
  CALLBACK --> API
  CALLBACK -->|pin or unpin| PINS
  CONTEXT -->|unobserved reads| API
  CONTEXT -->|read pins| PINS
  SETTINGS -.-> CONTEXT
  LOGGING -.->|default off, adapter overrides only| LOGGER
  API --> PROJECT
  API --> GLOBAL
  API --> CUSTOM
  LOGGER -->|one bounded outcome when enabled| JSONL
  CORESOURCE --> BUNDLE
  SHARED --> BUNDLE
  EXTERNAL --> BUNDLE
  UISOURCE --> BUNDLE
  BUNDLE -.->|UI ui-logging-runtime.generated.js| UIERROR
  BUNDLE -.->|core logging-runtime.generated.js| LOGGER
  BUNDLE -.->|nmnm-claude core-runtime.generated.js| API
  BUNDLE -.->|nmnm-claude logging-runtime.generated.js| LOGGER
```

### Ownership and runtime boundaries

- **Core:** [`packages/nmnm-core`](../packages/nmnm-core/) validates inputs, opens or migrates versioned databases, and performs reads and writes in SQLite transactions. Its persistence entry has no CLI parsing, harness behavior, logging policy, HTTP, MCP, embedding, or LLM-provider dependency. The additive `./logging` entry ships shared diagnostics without importing SQLite.
- **Clients:** the CLI and adapters select stores, map their host surfaces to core operations, and own their host-specific configuration. Pi's model-facing retain schema describes canonical values and create/patch intent; the host can reject schema-invalid calls before adapter execution or diagnostics. Core remains authoritative for persistence validation, including Unicode, calendar validity, and record existence. Project and global stores are separate SQLite files; the core also accepts an explicit path, which the CLI exposes as `--db`. A caller selects one store explicitly or composes project then global results where its interface supports both.
- **Pi presentation:** browser/list output escapes terminal controls without changing canonical records or model-tool JSON. Store-tab rendering bounds visible rows and marks selection for the host's regular/fullscreen layouts. Pagination retains a numeric focus index and clamps fallback selection when concurrent store changes invalidate a page. Native dialogs append page-local row numbers to disambiguate identical previews; actions still resolve exact `(store, id)` targets.
- **Local review UI:** [`packages/nmnm-ui`](../packages/nmnm-ui/README.md) serves packaged HTML/CSS/JavaScript from a foreground Node process on `127.0.0.1`. Explicit store registration opens existing databases read-only; per-store editing authorization enables writable core handles. Core `export()` supplies canonical snapshots for literal content search, source/lifecycle filtering, and globally ordered management pages. Mutations call `retain()` or `remove()` directly; no UI-owned SQL or adapter configuration. Mutations use the core logging observer; general errors use a UI-only bundled Logslines emitter. CLI bundles UI as a regular dependency and dynamically loads its shared foreground launcher for `nmnm ui`; normal terminal commands do not load UI.
- **Adapter state:** Pi, Claude, and OpenCode own context settings and per-adapter pin JSON files. Codex supports native `nmnm.jsonc` budgets, reinjection and merged autoretention guidance through trusted user context hooks, without pin management. Rules precede bounded memory indexes. Claude/Codex prompt hooks resolve settings before ephemeral cadence state; disabled reinjection accesses no state or stores. Pin/unpin actions use adapter files without modifying SQLite. Pi serializes pin updates with an exclusive lock and requires explicit cleanup after a crash. Shared `~/.local/share/nanomneme/config.jsonc` sets the logging default; user adapter settings override it. Project settings cannot authorize logging.
- **Shared diagnostics:** `shared/logger/` owns the catalog, JSONC resolution, logical-action observer, and file sink. Core ships this implementation and the pinned Logslines emitter together as one deployed logging module in `logging-runtime.generated.js`, exposed through `@openlines/nmnm-core/logging`. Caller bindings supply identity, user settings location, and normalized host correlation. `run` executes its callback exactly once, observes its result or exception when enabled, and preserves synchronous values, original promises, and original errors. Raw `open()` calls do not log.
- **Process routing:** Pi invokes core and logging directly. Claude's Node MCP server observes tools before MCP response formatting; its hooks and Node management CLI are separate processes. OpenCode's Bun plugins invoke a Node bridge for persistence and diagnostics; the management CLI runs directly under Node. Codex's absolute direct launcher binds to the actual session directory; separate user hooks emit read-only context. Preparation includes the complete physical locked production runtime tree. Schema rejection precedes operation logging; canonical results determine Logslines status before bounded MCP formatting. Context hooks do not log memory operations.
- **`nmnm-claude` distribution:** the plugin ships generated core and logging runtimes from the checkout, stamped with core version and license notices. Its registry-only lock covers external dependencies. CI checks generated bytes; a disposable copied install audits dependencies, exercises the full core contract against the deployed bundle, runs Claude tests, and checks stdio MCP/management operations without installing registry core. Native cache installation and provider behavior remain separate.
- **External source lifecycle:** `external/logslines/` is a checked-in snapshot selected by upstream release tag, with per-file SHA-256 provenance. `shared/fixtures/logslines-release.json` independently pins the reviewed release and is excluded from runtime packages. `npm run logslines:update -- <tag>` validates and replaces the snapshot/provenance and fixture, refreshes stale core/UI/Claude runtimes, runs the suite, and checks standalone packages. Later failures retain updates for review. Focused `external:check` compares against upstream; `external:update` replaces only snapshot/provenance. Offline fixture checks run through `npm test`; CI, package installation, and package runtime do not fetch Logslines.

The [standalone MCP adapter](../adapters/mcp/README.md) owns one stdio tool catalog, configurable launch-time workspace binding and provenance, and a private offline archive. Its optional user config path and the bound project JSONC file supply on-demand context settings. Memory operations, context reads, and diagnostics use public core APIs. The existing host-specific integrations continue to own their native lifecycle features.

Registry core consumers and CLI's UI dependency use compatible patch ranges recorded in their manifests. Use the first release containing required fixes as the floor; Claude instead ships a checked generated runtime. Release metadata checks enforce compatible patched floors, and Codex preparation verifies checkout core plus the full locked production runtime tree. Lockfiles and installed plugin bundles require explicit refreshes even when manifests use ranges.

## Local review UI

### UI session and mutation boundaries

- Store registrations and editing authorization live in server memory; selection and drafts live in the browser tab. Restarting the server clears registrations and write authorization.
- A single Add store control opens an authenticated directory browser over the launcher's filesystem. Explicit directory reads list entries; selecting a file registers it in place without uploads or recursive discovery.
- Store removal unregisters the server-side handle, closes its reader/writer, and revokes editing authorization without deleting the database. Re-adding opens read-only. The browser can collapse Stores while retaining its added-store count, and scroll five visible memory previews independently within 50-record pages.
- Registration and editing authorization use read-only core verification to reject schema/SQLite integrity failures, including incomplete version-marker lookalikes. Filename extensions do not determine compatibility; other health-report issues remain available through CLI verification.
- HTTP requests use a per-launch credential, exact local Host/Origin checks, bounded JSON bodies, and an asset allowlist. Theme and tab-session credentials are stored in the browser; memory content is not persisted there.
- `(store, id)` identifies records. Combined reads sort by newest `updated_at`, then store path and ID; separate stores do not share an atomic snapshot.
- Editing patches only changed allowed fields and preserves scope/provenance. Removed entries require explicit restoration; expired entries cannot be soft-removed. Purge remains explicit.
- Pre-write timestamp comparison detects stale records but is not atomic with core mutation. Full exports impose proportional memory/read costs. See the UI README for limits and future features.

## SQLite data model

Each project or global memory store is an independent versioned SQLite database. The following ER diagram reflects the schema in [`packages/nmnm-core/src/index.js`](../packages/nmnm-core/src/index.js).

```mermaid
erDiagram
  nmnm_meta {
    TEXT key PK
    TEXT value
  }

  memories {
    TEXT id PK "UUID v4"
    TEXT content "canonical memory content"
    TEXT kind "note|decision|preference|fact|instruction"
    TEXT scope "project|global"
    TEXT namespace "lowercase kebab-case slug"
    REAL importance "0 through 1"
    REAL confidence "0 through 1"
    TEXT created_at "UTC ISO-8601"
    TEXT updated_at "UTC ISO-8601"
    TEXT expires_at "nullable UTC ISO-8601"
    TEXT removed_at "nullable soft-delete timestamp"
    TEXT metadata "JSON object"
  }

  memory_tags {
    TEXT memory_id PK, FK
    TEXT tag PK "lowercase kebab-case slug"
  }

  memories_fts {
    TEXT content "FTS5 non-removed content, including expired"
  }

  memories ||--o{ memory_tags : "has tags"
```

### Canonical and derived state

- `nmnm_meta` stores schema metadata. A newly created store contains `schema_version`; `open()` rejects unknown, invalid, or newer schema versions and migrates writable older stores. Optional performance indexes evolve separately: writable opens install the current compact recency/count-covering index and retire only recognized legacy definitions in one transaction with a lock-time recheck, while indexless read-only stores and previously compatible core runtimes remain compatible. Installation happens during writable open, not necessarily during a memory mutation; the [core upgrade guide](CORE_CLI_MANUAL.md#optional-index-upgrades) covers caller side effects and first-open costs. Missing optional indexes are not integrity failures; reserved names are matched case-insensitively and conflicting definitions are reported without automatic repair.
- `memories` is canonical. `id` is a UUID; `metadata` is serialized JSON; `removed_at` implements reversible soft removal; and `expires_at` controls whether a record is active. A purge deletes the canonical row.
- `memory_tags` is derived from a memory’s normalized tag set. Its composite primary key prevents duplicate tags per memory, and `memory_id` is the schema’s database-enforced foreign key to `memories.id`.
- `memories_fts` is an FTS5 virtual table, not a foreign-key child. Core explicitly maintains it by SQLite `rowid`: retain/import inserts or refreshes an active memory’s content, soft removal deletes its index row, and `rebuildFts()` reconstructs it from non-removed canonical records, including expired rows. Here an active index entry means non-removed, not necessarily unexpired. Query retrieval joins it only when an FTS query is supplied and ranks matching rows with `bm25`.
- Core enables SQLite foreign keys and performs canonical writes, tag replacement, and FTS synchronization inside `BEGIN IMMEDIATE` transactions. This avoids treating direct SQLite writes as a supported integration surface.

## Persistence lifecycle

`retain` creates a UUID record or patches an existing one and clears `removed_at` on a patch. Patches replace tag rows only when the normalized set changes, and synchronize FTS when content changes or a removed row is restored; unchanged patches still advance `updated_at`. Retrieval and export hydrate tags in bounded batches within their snapshot, without changing exact totals or ordering. `recall` returns only active records. `retrieve` filters out removed records and, by default, expired records; it can filter by kind, scope, namespace, tags, source metadata, importance, confidence, and expiration state. `remove` is soft by default, removing the FTS entry while retaining canonical data for restoration; `--purge` removes tags and the canonical row permanently. `verify` checks SQLite integrity, schema shape, tag consistency, and FTS correspondence; `repair --rebuild-fts` rebuilds only the derived FTS index.

## Shared logging configuration and coverage

The [Logger manual](LOGGER.md#configuration-and-record-contract) owns configuration paths, correlation sources, record fields, permissions, and privacy rules. Diagnostics default off; raw error messages are not redacted. Core persistence methods do not emit records automatically.

- CLI observes recognized 4R, import/export, verify, and repair commands, including argument processing and output completion. Combined retrieval and repair produce one aggregate outcome.
- Adapters observe explicit 4Rs and supported management mutations. Context hooks, internal reads, navigation, read-only management, and canceled actions remain quiet. Host/schema rejection before dispatch is outside observation.
- OpenCode Node bridges own normal outcomes. A bridge spawn failure emits one host-side failed record; later transport errors do not replace a completed memory outcome.
- UI mutations use the shared `retain`/`remove` observer; general errors use a separate `ui.error` emitter. Each attempt rereads settings, and observed mutation errors are not duplicated.
- Model response formatting, refresh, and adapter protocol transport follow observation. Diagnostic failures preserve the action's result or original error.

Run `npm run validate` for read-only generation checks, tests, shipped-dependency audit, and installed-package validation. The shared CI/release workflow also gates Pi/OpenCode host compatibility and rendered Chromium/Firefox/WebKit checks. After `npm ci` and `npm run validate`, use the separate `npm run codex:update` command to prepare stable direct Codex dependencies, then restart Codex. Neither validation nor runtime fetches upstream Logslines.
