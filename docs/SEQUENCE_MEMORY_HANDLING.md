# End-to-End Memory Handling by Interface

This document follows memory requests, management mutations, and their diagnostic outcomes. SQLite access goes through the core API, and eligible explicit actions use its shared logging observer; persistence methods and context reads remain uninstrumented. Claude imports local generated core and logging runtimes built from the same sources, while other clients use `@openlines/nmnm-core` and `@openlines/nmnm-core/logging`. Observer participants share one source implementation, instantiated with each caller's identity and user configuration path.

## Shared core behavior

Each individual core call targets one physical store; CLI `retrieve --both` composes a project call followed by a global call. Standard project storage is `<cwd>/.nanomneme/memory.db`; standard global storage is `~/.local/share/nanomneme/memory.db` on Linux and macOS. The CLI and direct core callers may also supply an explicit custom path. Core `open()` enables SQLite foreign keys and returns a store handle; when creating a new store, it initializes the schema, and writable opens apply forward migrations and transactionally upgrade the optional compact recency index to cover structured counts without changing canonical records. Read-only opens neither install nor upgrade optional indexes. CLI/adapter callers generally close handles after operations; the UI retains readers until unregistration or shutdown and closes writers when editing is disabled, a store is unregistered, or the server stops. Write transactions acquire targets before patching, capture mutation results before commit, and keep canonical rows, tags, and FTS atomic. Reads use one database snapshot; lock waiting is bounded to five seconds. New POSIX stores request private modes; writable opens enable SQLite deletion protection and successful write transactions enable FTS5 deletion protection. Per-record update timestamps strictly advance. See the [Core and CLI Manual](CORE_CLI_MANUAL.md) for search, permissions, timestamp, and deletion guarantees and their limits.

`retain` creates a UUID v4 record or patches a known ID. A retain transaction writes the canonical `memories` row. Creation populates normalized `memory_tags` and FTS5 `memories_fts` rows; patches replace tags only when the normalized set changes and refresh FTS only when content changes or a removed record is restored. Unchanged patches still advance timestamps. Retrieval/export hydrate tags in bounded batches within their read snapshot; recall uses direct lookup. A patch clears `removed_at`, thereby restoring a soft-removed memory. `recall` returns active records; `retrieve` excludes removed records and can explicitly select expired records; reads are generally opened read-only by adapters to avoid creating a missing store. `remove` is soft by default: it removes the FTS row and timestamps the canonical row. The core API, CLI, and local review UI expose purge; adapter removal remains soft-only. `retrieve` joins FTS5 only when a text query exists and ranks within one database using BM25.

## Project summaries, compaction capture and brief reads

CLI `summary remove <id>` observes one `remove` action and uses core's atomic supported-summary target check and soft removal; missing stores stay absent. Briefs have no independent record to remove. CLI `summary add/update` validates bounded file/stdin JSON before opening writable project storage, then core validates again and performs the target check and canonical note/tag/FTS mutation in one transaction. The CLI observes the complete write/output as `retain`. CLI `brief` opens an existing project store read-only, selects eligible summaries within a single snapshot and returns deterministic bounded historical text and source IDs. Missing stores emit empty results without creation. Brief reads and pure rendering are unlogged. No transcript or separate model is involved; adapter brief delivery is opt-in through existing context settings.

Claude's optional compaction capture adds bounded checkpoint instructions in PreCompact and validates the matching output in PostCompact. Its temporary event marker is consumed before a project-only core write; core deduplicates the capture receipt in the creation transaction. No extra inference, transcript read or CLI subprocess occurs. Success logs one retain with null correlation; failure skips without repair/inference. Brief rendering uses the same existing read path. See the [capture contract](CORE_CLI_MANUAL.md#automatic-capture-contract).

OpenCode V1 appends instructions to `experimental.session.compacting` context, accepts text only from an identified live compaction message, and waits for successful `session.compacted`. V2 appends to the native compaction system prompt and consumes live `session.compaction.ended` text. Pending state is process-local, discarded before persistence and lost on reload; failed/opaque/moved/expired/policy-changed results skip capture. Node bridge validation and core receipts own persistence with OpenCode provenance and null diagnostic correlation; no history fetch or provider-stream rewriting occurs. Pi reads successful session_compact text, validates its native payload, rechecks capture enablement/location/trust, and automatically saves project-only with an opaque receipt before queued refresh. Capture opt-in authorizes this operation independently of ordinary autoretention rules; no UI is required. Ineligible attempts create no store. Codex autosummary integration is deferred and exposes capture unavailability; supplied summaries and read-only briefs remain available.

## `nmnm-cli`

**Implemented path:** the executable calls `executeCli` in `packages/nmnm-cli/bin/nmnm.js`. It identifies an eligible command before full argument parsing and observes the complete asynchronous command callback: synchronous `main()` processing, store work, output formatting, and stdout write completion. `main()` itself retains its synchronous interface and does not independently log. `verify` and `export` open existing stores read-only; `repair` opens an existing store writable and requires `--rebuild-fts`. Ordinary single-store 4Rs currently open writable/create-capable stores, including recall/retrieve/remove; their missing-store behavior differs from adapter shortcuts. `retrieve --both` opens only existing stores, but also uses writable handles. Both paths can install or upgrade the optional performance index before reading memories.

```mermaid
sequenceDiagram
  autonumber
  actor Operator
  participant CLI as nmnm executable
  participant Logger as shared logger
  participant Core as nmnm-core
  participant DB as selected SQLite stores
  participant Output as stdout or export file
  participant Log as nmnm-cli.jsonl

  Operator->>CLI: command and arguments
  CLI->>CLI: identify eligible operation before full parsing
  CLI->>Logger: run(operation, session_id = null, callback)
  Logger->>Logger: lazily resolve shared logging configuration
  Logger->>CLI: execute callback once
  CLI->>CLI: main parses input and resolves store policy
  alt single-store 4R operation
    CLI->>Core: open selected store and execute
    Core->>DB: query or canonical/tag/FTS transaction
    DB-->>Core: result, null, or empty page
    Core-->>CLI: canonical result
  else retrieve with --both
    CLI->>Core: validate selectors, read existing project then global
    Core->>DB: per-store retrieval without nested observers
    Core-->>CLI: one combined page with store labels
  else import, export, verify, or repair
    CLI->>Core: validate/import, export, verify, or rebuildFts plus verify
    Core->>DB: maintenance queries or transaction
    Core-->>CLI: transfer data or integrity report
  end
  CLI->>Output: format/write output, export file atomically if requested
  Output-->>CLI: completion or write error
  CLI-->>Logger: callback settles, or original error propagates
  opt effective logging enabled and diagnostics valid
    Logger->>Logger: classify aggregate result, report failure, or exception
    Logger->>Log: validate and append one bounded terminal record
  end
  Logger-->>CLI: preserve original result or error
  CLI-->>Operator: completed stdout and exit status, or existing error rendering
  Note over CLI,Logger: Help, version, and unknown commands bypass observation
```

### CLI-specific boundaries

- CLI trims and validates scope before opening a database. `retain` derives scope from the standard project/global selector and rejects mismatches; custom `--db` retain requires an explicit `--scope project|global` record label.
- `retrieve --both` composes retrieval across existing stores: project first, then global, with store provenance preserved and no comparison of BM25 scores across databases. Repair composes rebuild plus verification; each complete CLI command has one observed outcome.
- Export writes all canonical records, including expired and soft-removed rows, as JSONL. It deliberately excludes FTS rows and returns no retrieval-only score/store fields.
- Import validates the complete canonical input before opening a new destination, then inserts the complete batch transactionally. Repair rebuilds only FTS-derived state.
- The CLI attempts one opt-in terminal record for a recognized 4R/import/export/verify/repair command, including invalid eligible arguments, integrity-report failure, and output-writing failure. Export file replacement occurs inside `main()`; stdout completion occurs inside `executeCli`. No success is recorded before required writing completes. Internal validation stores and combined per-store reads do not emit separately; help/version/unknown commands bypass the observer. Logging does not contaminate stdout JSON or export JSONL.

## `nmnm-ui`

**Implemented path:** `packages/nmnm-ui/bin/nmnm-ui.js` and `nmnm ui` share the UI package launcher, which starts a foreground loopback server and opens the default browser unless `--no-auto` or `-na` is supplied. The credential URL is always printed; opener failure leaves the server running. Packaged browser JavaScript sends authenticated requests to the Node server, which imports core directly. The UI observes edit/expiry/restore as `retain` and remove/purge as `remove`. General request, launcher, and browser errors emit `ui.error` through a UI-only bundled emitter. Successful reads, navigation, canceled actions, and empty patches remain quiet; errors already observed as mutations are not emitted again.

1. Open Add store and browse the launcher machine's filesystem through authenticated directory-list requests. Select a database file; resolve its real path and deduplicate registrations. Open with `create: false, readOnly: true`; missing or incompatible stores fail without creation or migration. The file is opened in place, not uploaded.
2. Export canonical snapshots from selected read-only handles. Derive source choices, apply lifecycle and exact structured filters plus literal content search, sort by update time/store path/ID, and return a 50-record page. Detail reads use the same export API, including removed records.
3. Enable editing for one registered store; repeat read-only schema/SQLite integrity validation, then open a writable core handle with `create: false`. Opening the writer can install or upgrade the optional performance index before any memory mutation; read-only registration does not. Authorization lasts for the server session, and disabling editing closes that writer.
4. Before mutation, export the current record through the writer and compare `updated_at` with the browser's submitted value. Reject detected conflicts without discarding the browser draft; the check is not atomic with the following core call.
5. Apply allowed changed fields through `retain()`, restore through an explicit ID-only retain, or call `remove()` for confirmed soft removal/purge. Preserve scope and metadata; prevent editing removed records and soft-removing expired records.
6. Refresh the memory list after success. Removal/purge clears memory selection and resets details to their initial prompt; edits/restores refresh details. Browser interactions remain inert while requests run; navigation asks before discarding unsaved edits. Store removal separately unregisters and closes its reader/writer without deleting the database, then returns focus to Add store after the browser becomes interactive. Shutdown closes remaining handles and the HTTP server.

- API access uses a per-launch credential and exact local Host/Origin validation. Only registered store IDs identify mutation destinations.
- Registration verifies required Nanomneme tables/columns, FTS structure, and SQLite integrity before publishing a store handle. Unrelated SQLite and incomplete version-marker lookalikes fail without mutation; extensions are not identity checks.
- Separate stores are read independently; full exports incur proportional memory/read costs. Search is literal, without FTS ranking or Boolean syntax.
- The UI manages existing memories only: no creation, import/export controls, repair, bulk operations, adapter pins/settings, or context injection. See the [UI README](../packages/nmnm-ui/README.md) for features and limitations.

```mermaid
sequenceDiagram
  autonumber
  actor Operator
  participant Browser as workbench browser
  participant Server as Node launcher and server
  participant Core as nmnm-core
  participant DB as registered database
  participant Logger as mutation observer
  participant Errors as UI error emitter
  participant Log as nmnm-ui.jsonl

  Operator->>Browser: Add store and select an existing file
  Browser->>Server: authenticated registration request
  Server->>Core: open read-only, verify schema and SQLite integrity
  Core->>DB: existing-store reads, no migration
  Core-->>Server: compatible reader or rejection
  Server-->>Browser: registered store or error
  Operator->>Browser: enable editing, inspect and confirm a mutation
  Browser->>Server: authenticated request with store ID and updated_at
  Server->>Logger: run(retain or remove, callback), fresh shared settings
  Logger->>Server: execute callback
  Server->>Core: read current record and compare updated_at
  Note over Server,Core: Conflict check and mutation are separate operations
  alt stale timestamp or policy block
    Server->>Server: reject without mutation
  else mutation authorized
    Server->>Core: retain or remove using authorized writer
    Core->>DB: transactional canonical, tag and FTS updates
    Core-->>Server: result or original error
  end
  Server-->>Logger: callback result or exception
  opt diagnostics enabled
    Logger->>Log: append one mutation outcome
  end
  Logger-->>Server: preserve result or error
  Server-->>Browser: refresh or retain draft on failure
  Note over Browser,Server: Remove/purge resets details, unregister closes handles without deleting the file
  opt separate request, launcher or captured browser error
    Server->>Errors: emit general error, fresh shared settings
    Errors->>Log: one ui.error record when enabled
  end
  Note over Logger,Errors: Observed mutation errors are not emitted again
```

## Shared action observation and diagnostics

Each caller maps its surface to a closed operation name, supplies identity/configuration/correlation through its binding, and invokes `logger.run` with the complete action callback. The shared observer resolves configuration lazily, executes that callback exactly once even when diagnostics are disabled, and observes its returned value, original exception, or asynchronous settlement. It does not intercept raw core methods or start nested records for internal reads.

The following diagram is the implemented common pattern. Callback work varies by surface: model 4Rs include store presence checks, input conversion, opening, and execution; management includes target resolution and pin/memory mutation. Host schema validation and unknown-operation dispatch can reject before the observer. Caller-specific diagrams below show those entry points.

```mermaid
sequenceDiagram
  autonumber
  actor Host
  participant Adapter as caller interface
  participant Logger as shared logger
  participant Core as nmnm-core persistence
  participant State as SQLite store or adapter pin file
  participant Log as component JSONL file

  Host->>Adapter: explicit eligible action
  Adapter->>Adapter: map operation, bind identity, normalize host correlation
  Adapter->>Logger: run(operation, session_id, action callback)
  Logger->>Logger: first eligible invocation resolves config and starts timing if enabled
  Logger->>Adapter: execute callback exactly once, even when diagnostics disabled
  alt caller policy blocks action
    Adapter->>Logger: observation.setStatus(blocked)
    Adapter-->>Logger: original rejection or blocked result
  else selected read/remove store is absent
    Adapter-->>Logger: canonical null or empty page, no database creation
  else persistence or pin action is required
    alt pin or unpin
      Adapter->>State: read/write adapter-owned pin JSON
      State-->>Adapter: mutation result or error
    else memory operation
      Adapter->>Core: open store, execute operation, close handle
      Core->>State: query or transaction
      State-->>Core: memory result or error
      Core-->>Adapter: canonical result or original error
    end
    Adapter-->>Logger: callback result or original exception
  end
  opt effective logging enabled and diagnostic input valid
    Logger->>Logger: inspect terminal result transiently and select fixed catalog fields
    Logger->>Log: Logslines validation, safe serialization, append one record
  end
  Logger-->>Adapter: unchanged result or original error
  Adapter-->>Host: formatted response, notifications, or original rejection
  Note over Adapter,Logger: Model response formatting and refresh follow observation
  Note over Logger,Log: Diagnostic failures are contained, no raw result, error object, or stack trace is written
```

When enabled, the observer inspects canonical callback results transiently to classify outcomes: null recall/remove is `not_found`, zero-result retrieve is `empty`, and failed verify/repair reports are `failed`. Management callbacks can mark `not_found` or `blocked` explicitly. Exceptions are `failed` unless explicitly blocked. All blocked durations are null; other durations cover the observed callback and exclude logging work. The emitted envelope contains fixed catalog fields, identity, normalized session ID, duration, empty attributes, and failure summaries whose `error.message` carries the thrown error verbatim (falling back to the fixed catalog message when none is usable), with derived `error.kind` and `cause_kind`. It does not serialize memory-result payloads, host objects, or stack traces. Thrown error messages are not redacted and may include sensitive input, IDs, queries, or paths. Configuration, clock, validation, and sink failures suppress diagnostics and preserve execution; invalid diagnostic inputs suppress the record. No-op logging still runs the callback. See the authoritative [catalog](../shared/logger/catalog.js) and [observer](../shared/logger/index.js).

Shared `~/.local/share/nanomneme/config.jsonc` defaults logging off; user-level adapter `nmnm.jsonc` overrides only explicit booleans. Either invalid applicable configuration disables the caller, and project settings cannot authorize logging. Each shared logger instance caches the decision on its first eligible attempt; UI creates a fresh instance per mutation or general error. Pi `/reload` creates a fresh instance; Claude and Codex tools share their respective MCP-process instances; CLI, management commands and OpenCode bridges use per-process instances. The first emitted record creates `logs/<component>.jsonl`; logs use owner-only permissions and remain separate from memory databases and pin JSON. The [Logger manual](LOGGER.md#configuration-and-record-contract) lists exact override paths and correlation sources.

## Pi adapter

**Implemented path:** Pi first validates model arguments against the registered tool schema. Retain schemas expose canonical kinds/scopes, score bounds, slug/UUID/timestamp formats, and create/patch guidance; schema-invalid calls can fail before adapter execution and emit no adapter diagnostic. For calls that reach `adapters/pi/src/tools.js`, the adapter safely obtains the current host session ID and starts observation. Inside the callback, retain scope is trimmed and validated before selecting a store; other tools use their store selector. Project trust checks, missing-store shortcuts, input conversion, and core calls follow. Invalid scope reaching this callback, such as through a direct tool invocation that bypasses host validation, emits a failed outcome when diagnostics are enabled; invalid scope never creates a store. New retains add `metadata.source: "pi"`; ID patches preserve source when metadata is omitted. Bounded tool response formatting and future context refresh happen after observation succeeds. Pi tools and session management share a lazy logger from `adapters/pi/src/session.js`.

```mermaid
sequenceDiagram
  autonumber
  actor Model as Pi model
  participant Host as Pi argument validation
  participant Tool as Pi registered tool
  participant Logger as shared logger
  participant Core as nmnm-core
  participant DB as selected SQLite store
  participant Log as nmnm-pi.jsonl

  Model->>Host: invoke a 4R tool
  alt arguments fail tool schema
    Host-->>Model: validation error, no adapter execution or diagnostic
  else arguments pass tool schema
    Host->>Tool: execute with validated arguments
  Tool->>Tool: safely read host session ID
  Tool->>Logger: run(operation, session_id, callback)
  Logger->>Logger: resolve shared config plus Pi user override once per instance
  Logger->>Tool: execute callback
  Tool->>Tool: validate trimmed retain scope and select store
  alt retain scope is invalid
    Tool-->>Logger: scope validation error without creating store
  else project operation is untrusted
    Tool->>Logger: setStatus(blocked)
    Tool-->>Logger: original project-trust error
  else non-retain store is absent
    Tool-->>Logger: null or empty page without creating store
  else operation can access core
    Tool->>Tool: map core input, add source pi only for new retains
    Tool->>Core: open, execute 4R, close
    Core->>DB: read-only query or writable transaction
    DB-->>Core: result or error
    Core-->>Tool: canonical result or original error
    Tool-->>Logger: callback result or original exception
  end
  opt effective logging enabled
    Logger->>Logger: classify result, blocked duration is null
    Logger->>Log: append one bounded Logslines record
  end
  Logger-->>Tool: unchanged result or original error
  Tool->>Tool: queue refresh on successful mutation, format bounded JSON
  Tool-->>Model: bounded response or original operation error
  end
```
### Pi browser presentation

- The model‑free browser reads stores, escapes terminal controls without altering records, and caps previews to ten lines.
- Store tabs use height‑bounded windows and the host cursor marker for small fullscreen docks. Pagination keeps numeric focus; on concurrent removals it falls back to a remaining row or control, clamping selection. 
- Native dialogs number rows locally to resolve captured (store, id) targets. 
- Pin/unpin and confirmed soft removal respect logging and refresh boundaries. Tests cover output safety, navigation, and resizing, excluding live‑terminal acceptance.

### Pi diagnostic boundary

- Host schema validation precedes observation. Invalid kinds, scores, scopes, or formats can fail without `memory.retain_failed`, so logs omit some attempted calls. Core checks for non-whitespace/Unicode content, valid calendar dates, and record existence run after observation starts. Runtime calls still trim inputs; schemas request canonical, unpadded values.
- Each action passes normalized `ctx.sessionManager.getSessionId()` correlation, or null if absent, invalid, or throwing. The observer inspects results transiently and emits only the bounded envelope. Browser and `/memory` Pin/Unpin/Remove use `browser_*` and `command_*` catalog operations. Pin files are Pi-owned JSON, not SQLite data.
- Logger construction precedes registration; config loads on the first eligible call. Shared authorization and `<Pi agent directory>/nmnm.jsonc` follow common precedence. Enabled outcomes append to `~/.local/share/nanomneme/logs/nmnm-pi.jsonl` via core's generated runtime. Browser Remove preflight logs nothing for inactive targets, successful confirmation, or cancellation; exceptions may fail. Confirmed removal is observed separately, excluding confirmation time. Notifications and refresh stay outside observation.
- `session_start`, `session_compact`, and `before_agent_start` maintain the transient index. Autoretention guidance precedes index rows, covering minimal creation, original-store patches, and no untrusted-project fallback to global. Its 290-character reminder fits the budget; excess guidance is rejected, not truncated. The index reads existing stores/settings/pins only. Context injection, lifecycle events, `/memory` navigation/search/back/cancel, read-only commands, and canceled removals emit no diagnostics.

## Claude Code adapter

**Implemented path:** Claude Code spawns `adapters/claude/mcp/server.js`, which registers four schema-shaped tools and one process-shared lazy logger. Host/schema validation precedes handler dispatch. `src/operations.js` observes core input conversion, store resolution/presence checks, and execution; new retains add `metadata.source: "claude-code"` and ID patches preserve source when metadata is omitted. The shared outcome is selected before formatting content/details or serializing MCP responses.

```mermaid
sequenceDiagram
  autonumber
  actor Model as Claude model
  participant Host as Claude Code host
  participant MCP as local stdio MCP server
  participant Ops as Claude operations
  participant Logger as bundled shared logger
  participant Core as bundled core
  participant DB as selected SQLite store
  participant Log as nmnm-claude.jsonl

  Model->>Host: invoke memory tool
  Host->>MCP: MCP request
  MCP->>MCP: host/schema validation before handler dispatch
  MCP->>Ops: handleTool with process-shared lazy logger
  Ops->>Logger: run(4R operation, session_id = null, callback)
  Logger->>Logger: resolve shared config plus Claude user override once per instance
  Logger->>Ops: execute callback
  Ops->>Ops: map input and resolve selected store
  alt non-retain store is absent
    Ops-->>Logger: null or empty page without creating store
  else core call is required
    Ops->>Ops: add source claude-code only for new retains
    Ops->>Core: open, execute 4R, close
    Core->>DB: read-only query or writable transaction
    DB-->>Core: result or error
    Core-->>Ops: canonical result or original error
    Ops-->>Logger: callback result or original exception
  end
  opt effective logging enabled
    Logger->>Log: append one bounded terminal outcome
  end
  Logger-->>Ops: unchanged result or original error
  Ops->>Ops: invoke mutation callback and format content/details
  Ops-->>MCP: tool content or original exception
  MCP-->>Host: MCP protocol response
  Host-->>Model: native tool result
```

### Claude-specific boundaries

- The MCP process imports the plugin's generated core and logging runtimes directly, without a registry core dependency. It does not invoke the CLI, parse CLI output, run a daemon, or send network traffic.
- The `SessionStart` command hook independently builds transient `additionalContext` with optional autoretention guidance before the bounded read-only project/global index. `UserPromptSubmit` resolves settings before any session-state or memory access: disabled policy stops there; enabled policy advances an ephemeral counter and builds context only on cadence. Context failures emit nothing but advance the enabled count; invalid settings leave state untouched.
- The deterministic `bin/memory.js` management surface and `/nanomneme:memory` command use the same store/context helpers. Pins are Claude-specific files, not canonical SQLite state.
- Explicit tools append one opt-in terminal record to `nmnm-claude.jsonl` through the shared observer. Management pin/unpin/remove uses `command_*`; ambiguous targets are blocked and missing targets are not_found. Read-only management, schema rejection before dispatch, and read-only context hooks remain unlogged. Opt-in Claude compaction capture observes one retain when saving; skipped and replayed captures are unlogged. Current tool/management correlation is null. Restart the MCP process to refresh its cached logging settings.

## OpenCode adapter

**Implemented path:** OpenCode's server and TUI plugins run under Bun and use `adapters/opencode/src/bridge-client.js` to spawn a short-lived Node process. `src/bridge.js` parses one JSON request, validates an optional separate diagnostic context, and dispatches tools to `handleTool` or mutations to `mutate`. These Node helpers own shared logging; the bridge does not add a second observer. New retains add `metadata.source: "opencode"`. The bridge formats its JSON stdout response after the memory/mutation outcome has been observed.

```mermaid
sequenceDiagram
  autonumber
  actor Model as OpenCode model
  participant Bun as Bun server plugin
  participant Client as bridge client
  participant Bridge as short-lived Node bridge
  participant Ops as OpenCode operations
  participant Logger as shared logger
  participant Core as nmnm-core
  participant DB as selected SQLite store
  participant Log as nmnm-opencode.jsonl

  Model->>Bun: invoke native memory tool
  Bun->>Client: tool name, parameters, tool-context directory and host session ID
  Client->>Bridge: spawn Node and send one JSON request
  Bridge->>Bridge: validate diagnostic_context, derive trusted session ID
  Bridge->>Ops: handleTool with Node logger and trusted correlation
  Ops->>Logger: run(4R operation, session_id, callback)
  Logger->>Logger: resolve shared config plus OpenCode user override
  Logger->>Ops: execute callback
  Ops->>Ops: map input and resolve selected store
  alt non-retain store is absent
    Ops-->>Logger: null or empty page without creating store
  else core call is required
    Ops->>Ops: add source opencode only for new retains
    Ops->>Core: open, execute 4R, close
    Core->>DB: read-only query or writable transaction
    DB-->>Core: result or error
    Core-->>Ops: canonical result or original error
    Ops-->>Logger: callback result or original exception
  end
  opt effective logging enabled and diagnostic context valid
    Logger->>Log: append one bounded terminal outcome
  end
  Logger-->>Ops: unchanged result or original error
  Ops-->>Bridge: formatted tool result or original exception
  Bridge-->>Client: JSON stdout response
  Client-->>Bun: parsed response or safe transport/parse error
  Bun-->>Model: native tool result
  Note over Client,Logger: Bridge spawn failures emit one host-side failed record, request-parse failures before observation have no diagnostic record
  Note over Bridge,Client: Response transport failures do not change a completed core outcome
```

### OpenCode-specific boundaries

- The Bun host imports the sqlite-free `@openlines/nmnm-core/logging` subpath for spawn-failure diagnostics; Node bridge processes own core persistence, SQLite, pins, and index operations.
- V1 `experimental.chat.system.transform` rebuilds transient context through the bridge. V2 uses the primary session context hook and resolves the session's location each time; auxiliary title/generate requests have no additional memory hook; optional compaction capture has its own lifecycle. The next primary request gets a fresh index. Neither uses Pi/Claude-style cadence gating.
- The browser and `nmnm-opencode` CLI are model-free. V1 browser calls the terminal-local bridge; V2 sends authenticated, location-scoped plugin RPC through the connected client to the server's bridge, using server-owned home/settings/pins. Changed locations reject stale selections; no local fallback or automatic mutation retry exists. The standalone Node CLI remains host-API-independent. No extra MCP server or Bun-to-SQLite path is introduced.
- V1 tool routing uses the tool-context directory; V2 resolves the host session's absolute location. Both forward the host session ID separately from model parameters for diagnostics. Browser and CLI correlation remains null.
- Tools use the shared 4R catalog; Node `mutate` uses `browser_*` and the direct Node CLI uses `command_*`. Enabled outcomes append to `nmnm-opencode.jsonl`; index/status/browse/detail and canceled removal stay unlogged. The bridge accepts a nullable/nonempty session ID separately from model parameters. Malformed diagnostic context suppresses emission without stopping the action. Proven bridge spawn failures emit one host-side `failed` record with the error verbatim; parsing/rejection before observation has no memory diagnostic, and later response transport/parse failure does not replace a completed memory outcome.

## Codex adapter

**Implemented path:** Codex launches an absolute stdio MCP entrypoint with no configured cwd; the launcher binds to the actual session directory. Schema rejection precedes operation observation. The handler validates semantics/store selection, executes core and calculates bounded output inside the observer; canonical results determine Logslines status before MCP formatting. Creation forces Codex provenance; ID patches preserve metadata. Separate trusted user hooks deliver startup context and actual prompt reinjection from native settings, reading stores without creating them. Preparation includes the complete locked production runtime tree.

```mermaid
sequenceDiagram
  autonumber
  actor Model as Codex model
  participant Host as Codex MCP client
  participant Server as direct Node MCP server
  participant Logger as shared logger
  participant Core as bundled nmnm-core
  participant DB as selected SQLite store
  participant Log as nmnm-codex.jsonl
  Note over Host,Server: Absolute launcher uses actual Codex session cwd
  Model->>Host: call a memory tool
  Host->>Host: apply tool approval policy
  Host->>Server: tools/call with model arguments
  alt schema invalid
    Server-->>Host: bounded tool error without memory logging
  else schema valid
    Server->>Logger: run operation with launch correlation
    Logger->>Logger: resolve logging once per connection
    Logger->>Server: execute callback once
    Server->>Server: validate semantic input and selected store
    alt read or removal of absent store
      Server-->>Logger: null or empty canonical page
    else core call required
      Server->>Core: open selected store, execute 4R, close
      Core->>DB: read or writable transaction
      DB-->>Core: result or error
      Core-->>Server: canonical result or error
      Server->>Server: calculate bounded response or record page
      Server-->>Logger: canonical result or original exception
    end
    opt logging enabled
      Logger->>Log: append one terminal outcome
    end
    Logger-->>Server: unchanged result or original error
    Server-->>Host: MCP result or bounded tool error
  end
  Host-->>Model: deliver tool response
  Note over Server,Logger: Separate read-only context hooks and MCP-only writes
```

### Codex-specific boundaries

- Codex supports native `nmnm.jsonc` context budgets, reinjection, logging and merged autoretention rules. It exposes no arbitrary database path, purge, import/export, verify/repair, pins or management CLI; those maintenance operations remain in the separate CLI/workbench.
- Direct registration leaves cwd unset and uses a stable absolute launcher. Trusted SessionStart/UserPromptSubmit hooks render complete rules before bounded project/global indexes; SessionEnd clears disposable cadence state. Context settings reload per event, zero budget avoids store access and failures never block the host. Autoretention is model guidance; hooks do not write memories. Ordinary model writes use MCP; explicit supplied-summary writes use the CLI.
- Handler-executed 4Rs use shared diagnostics with launch-supplied thread/session correlation, otherwise null. Model-supplied correlation is rejected. Discovery, schema rejection and host approval refusal occur before operation logging; restart the server to adopt changed logging settings.

## `nmnm-mcp`

Local stdio clients launch the same entry point. The launcher resolves the project and trusted metadata once from configuration. Each of the four memory operations validates its arguments before opening the selected store through public core APIs. The shared observer classifies the canonical result in `nmnm-mcp.jsonl` when enabled, then the server projects the result into the bounded MCP response. Discovery and host-denied calls never reach storage or the observer. An explicit `memory_context` call merges settings from the selected user JSONC file and the bound project file, then returns guidance, previews, and an optional brief within budget. This path opens existing stores read-only and emits no operation row. The [standalone adapter manual](../adapters/mcp/README.md) describes launch settings and store selection.

## Management and context flows

| Surface | Observed callback | Catalog operations | Unlogged work or post-action delivery |
|---|---|---|---|
| Pi browser | Pin/unpin target check and pin write; confirmed soft remove | `browser_pin`, `browser_unpin`, `browser_remove` | Navigation, successful preflight/confirmation, cancellation, notification, refresh |
| Pi `/memory` | Mutation target resolution and pin/soft-remove action | `command_pin`, `command_unpin`, `command_remove` | Status/list/refresh, response notification, context rebuild |
| Claude management | Qualified/unqualified target resolution and pin/soft-remove action | `command_pin`, `command_unpin`, `command_remove` | Invalid command usage, status/list/search/show, final text/protocol relay |
| OpenCode TUI | Node bridge mutation target check and pin/soft-remove action | `browser_pin`, `browser_unpin`, `browser_remove` | Bun-side confirmation/cancellation, browse/detail/index reads, UI refresh |
| OpenCode management | Node CLI target resolution and pin/soft-remove action | `command_pin`, `command_unpin`, `command_remove` | Invalid command usage, status/list/search/show, final text output |

Pin/unpin touches each adapter's JSON pin file; soft remove calls core and leaves matching pins configured until explicitly unpinned. Pi pin mutations take an exclusive same-directory lock, reread while held, and atomically replace the file; a lock is never reclaimed automatically, so a crash-left lock requires manual removal after all writers stop. Target resolution may perform several core reads, but only the outer mutation is observed. A missing target yields the catalog's not_found outcome where supported; ambiguous command targets yield blocked for the implemented resolving surfaces. Codex has no management mutation surface. Pi/Claude/Codex context hooks and OpenCode's per-request context bridge call core directly without an observer, so startup or prompt-time reads create no diagnostic records.

## Cross-interface comparison

| Interface | Host-to-core route | New-record provenance | Missing-store read/remove behavior | Context/index path | Management surface | Logslines diagnostics |
|---|---|---|---|---|---|---|
| `nmnm-cli` | Node CLI directly imports core | Caller-controlled metadata | Single-store 4Rs may create a store; `--both` skips absent stores | None | CLI itself | Yes: explicit commands, including maintenance and output completion |
| `nmnm-ui` | Browser → foreground Node HTTP server → core | No creation; existing metadata preserved | Explicit registration fails; no creation | None | Existing-record review, edit, expiry, remove, restore, purge | Opt-in mutations and general errors; successful reads remain quiet |
| Pi | Pi extension directly imports core | `"pi"` | `null` for recall/remove; empty page for retrieve; no creation | Hooks build bounded next-prompt index | `/memory` command and browser | Yes: model 4Rs and browser/command mutations under effective shared/user settings |
| Claude Code | Local stdio MCP server directly imports core | `"claude-code"` | `null` for recall/remove; empty page for retrieve; no creation | SessionStart and optional UserPromptSubmit hooks | `bin/memory.js` and `/nanomneme:memory` | Yes: explicit 4Rs and management mutations |
| OpenCode | Bun plugin → short-lived Node bridge → core | `"opencode"` | `null` for recall/remove; empty page for retrieve; no creation | Per-request system transform through bridge | `nmnm-opencode` CLI and optional TUI | Yes: Node operations and mutations; bridge spawn failures observed host-side, other pre-bridge failures unobserved |
| Codex | Direct stdio MCP launcher → bundled core | `"codex"` | not_found for recall/remove; empty retrieval; no creation | Trusted startup and optional prompt context hooks | None | Yes: handler-executed 4Rs; schema/approval rejection and context hooks are unlogged |
| Standalone MCP | Local stdio launcher → public core API | Launch-supplied `--source` | `not_found` for recall/remove; empty retrieval; absent stores stay absent | Explicit `memory_context` with optional project brief | Separate CLI or Workbench | Opt-in 4Rs in `nmnm-mcp.jsonl`; context reads stay quiet |

## Dev notes

- The diagrams intentionally show the normal 4R path and the most consequential missing-store/trust branch. They do not model every validation exception, configuration parse failure, or UI selection state.
- The core transaction labels group several SQL statements into one semantic step. The authoritative physical schema, constraints, and derived-state details remain in [the architecture document](ARCHITECTURE.md) and [core source](../packages/nmnm-core/src/index.js).
- Each logger call surrounds the complete callback; emission follows its terminal result or exception. For asynchronous callbacks, `run` returns the original promise immediately and the record waits for settlement; diagrams group those steps into the terminal outcome. Error arrows group thrown/rejected errors with normal returns for readability. Logger internals combine the catalog, configuration resolver, Logslines emitter, and sink within one generated module. Adapter response serialization lies outside observation; CLI output completion lies inside it.
