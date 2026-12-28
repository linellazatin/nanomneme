# Changelog

## 0.12.4 - Pi 1.12.0 compatibility coverage

| Component | Version |
| --- | --- |
| Repository | 0.12.4 |
| `@openlines/nmnm-pi` | 0.5.4 |

### CI

- The blocking Pi compatibility matrix is streamlined to the exact floor `1.0.0` and the exact assessed host `1.12.0`; the rolling per-minor lanes are removed and the locked development host stays covered by the main validate lane. The `1.12.0` lane requires the threading and native compaction checks, and the runner accepts the exact `1.12.0` selector. The native delivery job's pinned host moved to the assessed Pi 1.12.0 cohort. The adapter runtime and Pi 1.0.0 minimum are unchanged. See the [Pi compatibility boundaries](adapters/pi/docs/PI_ADAPTER_MANUAL.md#boundaries) for coverage and limits.
- A weekly canary workflow (`pi-canary.yml`) resolves the registry's current latest stable Pi once with `--canary`, then uses that exact version for the adapter suite, summary, and failure issue. New minors join the blocking matrix only through a full assessment, not per release.

### Verification

- The full Pi adapter suite passed against the exact Pi 1.12.0 host (176 tests, no skips, with threading and native compaction required) and against the locked Pi 1.8.0 baseline (177 tests). Packed adapter artifacts load in a clean Pi 1.12.0 installation and register their `/memory` command. Pi 1.12.0 is a small host delta (a `semver` security bump, a `bash` timeout-message fix, and Radius/Google wording) with no extension API changes.

## 0.12.3 - Dependency fixes and adapter CI updates

| Component | Version |
| --- | --- |
| Repository | 0.12.3 |
| `@openlines/nmnm-pi` | 0.5.3 |
| `@openlines/nmnm-claude` | 0.3.4 |

### Fixed

- Updated the MCP SDK and its dependencies in both the root and independent `nmnm-claude` locks.
  - The root lock also resolves other reported advisories without changing the locked `nmnm-pi` development host. Root overrides do not affect separately installed Pi hosts.
- SQLite contention tests now use the same five-second busy timeout as core so a brief read lock does not fail the fixture writer's commit. Core runtime behavior is unchanged.

### CI

- Blocking `nmnm-pi` compatibility checks now include the newest stable patches on the Pi 1.10 and 1.11 lines. Both lanes require threading and native compaction checks. The runner also accepts exact Pi 1.11.0; the adapter runtime and Pi 1.0.0 minimum are unchanged. See the [Pi compatibility boundaries](adapters/pi/docs/PI_ADAPTER_MANUAL.md#boundaries) for coverage and limits.
- Blocking native delivery checks cover packed `nmnm-pi` and `nmnm-opencode` adapters, copied Claude and Codex hooks, and standalone MCP journeys in all four hosts.
  - `nmnm-codex` checks include terminal hook review and disable unrelated marketplace sync in disposable profiles. A separate Hermes lane checks archive discovery on a pinned host revision. Missing, skipped or todo tests fail the lane.

### Verification

- All 13 Pi, seven OpenCode and four Node compatibility lanes passed locally. The Pi 1.10.0 and 1.11.0 checks covered threading and native compaction with a local test provider.
- The root and independent `nmnm-claude` audits reported no dependency advisories. Chromium, Firefox and WebKit Workbench checks passed; manual accessibility checks remain outstanding.

## 0.12.2 - Project store Git ignore safeguard + CI updates

| Component | Version |
| --- | --- |
| Repository | 0.12.2 |
| `@openlines/nmnm-core` | 0.4.2 |
| `@openlines/nmnm-cli` | 0.5.2 |
| `@openlines/nmnm-ui` | 0.1.6 |
| `@openlines/nmnm-pi` | 0.5.2 |
| `@openlines/nmnm-opencode` | 0.4.2 |
| `@openlines/nmnm-claude` | 0.3.3 |
| `@openlines/nmnm-codex` | 0.4.2 |
| `@openlines/nmnm-mcp` | 0.1.2 |

### Changed

- Creating a missing `.nanomneme/memory.db` adds a sibling `.gitignore` containing `*` when absent; existing databases and ignore files are untouched.
- `nmnm-core` consumers require the updated patch
  - Note: [`nmnm-claude`](adapters/claude/docs/CLAUDE_ADAPTER_MANUAL.md#refresh-bundled-runtimes-and-external-dependencies) bundles regenerated core; prepare and restart [`nmnm-codex`](adapters/codex/docs/CODEX_ADAPTER_MANUAL.md#refresh-after-checkout-updates) installations and rebuild standalone [`nmnm-mcp`](adapters/mcp/README.md#install) archives to pick up the change

### CI

- Blocking CI checks the exact Pi and OpenCode minimum versions and the newest stable patch on every reviewed minor line through Pi 1.9 and OpenCode 2.5. The locked development host is unchanged.

## 0.12.1 - Pi integration and release-readiness fixes

| Component | Version |
| --- | --- |
| Repository | 0.12.1 |
| `@openlines/nmnm-core` | 0.4.1 |
| `@openlines/nmnm-cli` | 0.5.1 |
| `@openlines/nmnm-ui` | 0.1.5 |
| `@openlines/nmnm-pi` | 0.5.1 |
| `@openlines/nmnm-opencode` | 0.4.1 |
| `@openlines/nmnm-claude` | 0.3.2 |
| `@openlines/nmnm-codex` | 0.4.1 |
| `@openlines/nmnm-mcp` | 0.1.1 |

### Breaking

- **Node.js:** All component engine ranges now exclude Node 23. Its official builds lack FTS5 in built-in `node:sqlite`, so they cannot run nanomneme. Existing minimums are unchanged; use a supported FTS5-capable Node 22 or Node 24+ runtime.
- **Pi:** `nmnm-pi` requires **Pi 1.0.0 or later**, with the same minimum for its optional host peer and required TUI peer. Upgrade older hosts before updating the adapter.
- **Pi codemode:** Memory tools now return objects or `null` instead of JSON strings in codemode. Remove `JSON.parse` around tool calls. Direct model-facing JSON is unchanged.
- **OpenCode:** `nmnm-opencode` requires **OpenCode 2.0.0 or later**. V1 support and the `NanomnemePlugin` and `nanomnemeTui` named exports are removed. Upgrade the host, replace singular `plugin` entries with `plugins`, and remove old file-based registrations. If you explicitly configure the TUI, move its registration from `tui.jsonc` to global `cli.json`. Existing stores, settings and pins need no migration.
- **OpenCode tool results:** Retain, recall and retrieve responses over 50 KiB now return a `truncated` summary with IDs and previews instead of full records. Scripts that read these results must handle summaries. Narrow retrieval or use the core CLI/export for full data; do not retry a successful write.

### Changed

- `nmnm-core` consumers require compatible patched-core ranges; CLI also requires the updated UI. Claude bundles regenerated core/logging runtimes. Codex installations need preparation and restart; standalone MCP archives need rebuilding.
- The development lock uses Pi 1.8.0; host checks accept stable 1.8 patches. Pi storage, trust and transient context are unchanged.
- Removing OpenCode V1 also removes its plugin dependency, Zod/Effect TOML overrides and standalone audit exception.

### Added

- Tool annotations mark recall/retrieval read-only and idempotent; retention potentially destructive/non-idempotent; soft removal potentially destructive/idempotent. Permissions and project trust still apply.
- Real SDK/QuickJS nested-call tests cover CRUD, nulls, truncation, validation/core failures, permission denial, project/global trust and mutation-triggered context refresh/removal.
- Output schemas for all four `nmnm-pi` memory tools, with identical bounded text/structured values, missing-target nulls and oversized-result summaries. Neither channel exposes unbounded originals.
- Blocking `nmnm-pi` lanes cover exact 1.0.0 and patch lines through 1.8, replacing pre-floor lanes. Full release-cohort pinning/verification prevents older caret dependencies from retaining newer internals. Modern lanes require threading tests; exact-floor/current lanes require the selected CLI's seven-case native compaction probe. Missing, skipped or empty required suites fail.
- Blocking `nmnm-opencode` lanes cover 2.0.0, 2.0.29, 2.3.0 and 2.4.4. Each requires native tool/RPC routing, brief delivery, compaction capture and a connected terminal with live reload.
- Blocking Node compatibility CI runs the full repository suite and generated-runtime checks on the exact Node 22.19.0 engine floor and Node 24, 25 and 26 for PRs, main and tagged releases. The runner verifies the installed version; regression tests cover lane selection and engine ranges. Node 23 is excluded because its official builds lack built-in FTS5.

### Fixed

- `nmnm-core` preserves embedded `NUL` through SQLite-side JSON quoting before Node decoding, without migration or content rewrites. Patches/restores preserve hidden tails; verification detects hidden field/tag/schema-version suffixes and full-content FTS mismatches; briefs reject mismatched suffix edits.
  - Generic-content, JSONL, packed-core and bundled-`nmnm-claude` regressions cover this. Summary control validation is unchanged; previously overwritten content is not automatically recovered.
- `nmnm-core` rejects dangling database symlinks without leaving empty targets after failed publication; valid store symlinks and concurrent first-use writers still work. `nmnm-core`, `nmnm-cli`, bundled-`nmnm-claude` and packed-consumer regressions cover creation safety.
- `nmnm-opencode` defers browser keymap registration until the provider mounts on 2.0.0. Unloading releases the slot and aborts browser requests.
- `nmnm-opencode` bounds successful results before bridge transport without changing stored data. Post-start buffer/exit/parse failures report unknown outcomes without logging failure; only spawn errors without a child PID emit host-side failed diagnostics. Regressions cover exact byte limits, Unicode/JSON escaping, metadata, large pages, complete stored content and Node/Bun transport.
- `nmnm-pi` retrieval schemas accept optional numeric BM25 scores; ordinary memory schemas remain unscored. Direct, SDK/codemode and packed-package checks cover scored retrieval.
- `nmnm-pi` TUI browser clamps deeply invalidated pages after concurrent removals, preserving counts, rows and pagination focus in regular/fullscreen layouts.

### Verification

- Installed CLI checks covered memory edits, JSONL transfers, and database verification and repair. The `nmnm-cli` and `nmnm-opencode` tools preserved text containing `NUL` bytes.
- `nmnm-pi` passed compatibility checks on 1.0.0, 1.0.4, 1.2.0, 1.5.2, 1.6.1, 1.7.0 and 1.8.0, with compaction capture checked on 1.0.0 and 1.8.0. Pi 1.8.0 also passed project/global isolation, regular and fullscreen `/memory`, and standalone MCP memory checks.
- `nmnm-opencode` passed memory, brief, compaction capture, and terminal reload checks on 2.0.0, 2.0.29, 2.3.0 and 2.4.4, including installed packages on 2.0.0 and 2.4.4. Host checks used local test providers, not paid services. Windows remains unverified.
- `nmnm-ui` workbench browsing and editing passed in Chromium, Firefox and WebKit. Automated accessibility checks reported no violations; some contrast checks still need manual review.
- The standalone `nmnm-opencode` install had no reported dependency advisories. The repository audit flagged four packages with moderate findings in MCP HTTP and Anthropic webhook dependencies. It reported no high or critical findings. Neither audit covers dependencies installed by the host.

## 0.12.0 - Standalone MCP adapter

| Component | Version |
| --- | --- |
| Repository | 0.12.0 |
| `@openlines/nmnm-mcp` | 0.1.0 |
| `@openlines/nmnm-claude` | 0.3.1 |

### Added

- Private standalone MCP adapter `nmnm-mcp` with one configurable launcher for local stdio clients, four bounded memory operations, shared local SQLite stores, and opt-in Logslines diagnostics.
- Relocatable offline archive with checkout core, the locked MCP server SDK and production dependencies.
- Added `--config` to select the standalone user JSONC file and a read-only `memory_context` tool that merges user and project settings for guidance, previews, and optional briefs. Added configuration examples for Claude Code, Codex CLI, Pi, OpenCode, and Hermes.

### Fixed

- Standalone MCP retention now advertises potentially destructive updates because patches can replace existing memory fields; removal remains potentially destructive and context/read tools remain read-only.
- Updated the root and independent `nmnm-claude` dependency locks to patched `cross-spawn`, with a temporary root override for OpenCode's pinned transitive dependency. `nmnm-claude`'s package and plugin manifest advance together to `0.3.1` so copied marketplace installations can adopt the updated dependency lock. Existing adapter implementations and the production audit gate remain unchanged.
- OpenCode V1 compatibility checks prepare the native host's plugin dependencies in a disposable directory before running native and terminal tests, avoiding startup stalls in its background installer.

### Verification

- Passed modern and legacy stdio tests, an offline archive run built with both existing adapter directories absent, and native macOS CLI simulations.
- Claude Code and Codex checks covered cross-host storage, approvals and denials, restart and resume, and removal alongside a second registration.
- OpenCode V2 discovered all five tools and verified independent project stores.
- Pi’s built-in MCP client exercised the four memory operations, provenance, Logslines, workspace isolation, restart, and unregistering.
- Claude Code, Codex, OpenCode V2, and Pi exercised configured context.
- Hermes Agent discovered all five tools from its YAML registration.

## 0.11.0 - Project work summaries and startup briefs

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.11.0 |
| `@openlines/nmnm-core` | 0.4.0 |
| `@openlines/nmnm-cli` | 0.5.0 |
| `@openlines/nmnm-ui` | 0.1.4 |
| `@openlines/nmnm-pi` | 0.5.0 |
| `@openlines/nmnm-opencode` | 0.4.0 |
| `@openlines/nmnm-claude` | 0.3.0 |
| `@openlines/nmnm-codex` | 0.4.0 |

Core and adapters receive minor bumps for summary/brief capabilities; UI's patch refreshes its core dependency only. Claude bundles the matching core and plugin version. Codex remains a private direct adapter.

### Added

- `nmnm-cli` adds project-only `summary add`, `summary update` and `brief`, with bounded file/stdin JSON, canonical transfer, safe summary updates and existing retain diagnostics. Automatic adapter brief delivery is opt-in.
  - Guarded `summary remove <id>` and core `removeSummary` soft-remove project summary sources atomically; subsequent briefs fall back to remaining history or become empty.
- `nmnm-pi`, `nmnm-opencode`, `nmnm-claude` and `nmnm-codex` context delivery supports opt-in project briefs within existing budgets, preserving ordinary guidance and previews, pin priority, and project isolation.
- `nmnm-claude` and `nmnm-opencode` V1/V2 add default-off `summary.autocapture.enabled`: structured checkpoint generation within the existing compaction call, followed by validated project persistence; no transcript reads or repair inference. Brief delivery remains independently opt-in.
- `nmnm-pi` adds default-off automatic native compaction capture authorized by feature opt-in, independent of ordinary autoretention rules and UI availability; shared core/CLI support bounded native-text summaries, ID corrections/removal and historical briefs across adapters. No extra inference or transcript access. Codex capture remains unavailable.
- `nmnm-core` adds pure capture instructions/extraction and create-only summary attribution/transactional capture receipts; matching retries preserve records and removals, while conflicting retries fail. CLI defaults and canonical schema remain unchanged.
- `nmnm-core` validates and stores explicitly supplied project work summaries and renders deterministic bounded historical briefs without models, transcript access, schema migration or read-side writes.

### Compatibility and release exception

- `nmnm-claude` now requires **Claude Code 2.1.196 or later**. Capture needs matching prompt IDs in `PreCompact` and `PostCompact`; older hosts without `PostCompact` can **reject** the entire hook file even when capture is off. Upgrade the host before updating the plugin.
- This release accepts the inherited [standalone OpenCode dependency audit failure](adapters/opencode/docs/OPENCODE_ADAPTER_MANUAL.md#standalone-dependency-audit-exception) pending upstream fixes. The checkout production audit remains blocking; root overrides do not protect registry installs or Bun-managed caches.

### Fixed

- Briefs and the `nmnm-codex` capture notice use spare context budget so they cannot displace ordinary guidance or memory previews.
- `nmnm-core` rejects sparse summary arrays during validation with a field-specific error.
- Matching capture retries survive JSON export/import that reorders object keys, without writing a duplicate or restoring a removed record.

### Documentation

- Added dedicated summary/brief feature subsections covering origin, structured/native formats, architecture and component capability tables; `nmnm-codex` autosummary capture is explicitly deferred while manual summaries and briefs remain available.
- Clarified summary repair after kind/namespace edits, separated `nmnm-opencode` index delivery from compaction capture, and updated `nmnm-claude` hook/write boundaries and complete capture settings template.

### Validation

- After the receipt fix, native-enabled `npm run validate` passed 698 of 699 (skipped 1, no failures) repository tests and standalone package checks; the trusted native Codex test was not rerun. The shipped Claude plugin passed brief delivery and manual/automatic capture on Claude Code 2.1.196 and 2.1.330.
- `nmnm-pi` native capture covers installed and minimum hosts, full-text persistence, fresh-session briefs, and eligibility without extra inference. Real-model semantics and overflow recovery remain unverified.
- Live simulations cover 15 scripted memory operations per native `nmnm-claude`, `nmnm-codex` and `nmnm-opencode` V1/V2 adapter and loaded `nmnm-pi` runtime, plus 34 CLI invocations across memory, summary, brief, transfer and integrity operations.
- Native `nmnm-claude` covers manual and automatic compaction, cancellation, provider failures and rejected output. `nmnm-opencode` covers manual compaction, provider failures and absent or invalid checkpoints. Both verify provenance, fresh-session briefs and unchanged inference counts. `nmnm-pi` RPC checks cover manual and automatic capture without extra compaction calls or approval prompts.
- Native `nmnm-codex` trusted SessionStart and `nmnm-opencode` V1/V2 brief delivery pass with synthetic providers; Codex registration/trust stays unchanged, and OpenCode disablement/source removal are covered. Installed tarball checks cover `nmnm-cli`/`nmnm-core` summary lifecycle, `nmnm-claude` generated core contracts, and `nmnm-opencode`/`nmnm-pi` capture routing.

## 0.10.0 - Core SQLite operations enhancements

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.10.0 |
| `@openlines/nmnm-core` | 0.3.3 |
| `@openlines/nmnm-cli` | 0.4.3 |
| `@openlines/nmnm-ui` | 0.1.3 |
| `@openlines/nmnm-pi` | 0.4.9 |
| `@openlines/nmnm-opencode` | 0.3.3 |
| `@openlines/nmnm-claude` | 0.2.4 |
| `@openlines/nmnm-codex` | 0.3.1 |

Adapter patch releases refresh core dependencies/generated packaging only; handwritten adapter behavior is unchanged.

### Changed

- `nmnm-core` patches avoid unchanged tag and FTS rewrites while preserving timestamps, restoration, secure-deletion settings, and transaction guarantees.
- `nmnm-core` retrieval and export hydrate tags in bounded batches without changing search ordering, exact totals, or the canonical store schema.
- Writable opens install an optional compact recency/count-covering index and retire only recognized legacy definitions atomically, without canonical migration or rejecting older runtimes; read-only stores may remain indexless or keep either legacy index.
- Reserved index names are recognized case-insensitively, including quoted identifiers. Conflicts remain report-only. Source-count hints stay covering with or without statistics; newly covered structured filters retain planner choice.
- `nmnm-pi` development validation uses `~1.6.0` per latest pi coding agent release
  - CI retains older compatibility lanes and adds `~1.6.0`, with required threading coverage on both modern lanes. The supported host floor and adapter runtime behavior are unchanged.

### Fixed

- Kind/scope/importance/confidence counts no longer require canonical-row lookups through the recency index. Compact timestamp keys preserve full-range UTC millisecond ordering and UUID ties without rewriting records or adding automatic statistics maintenance.
- Verification refreshes cached FTS state inside its existing read snapshot before SQLite integrity checking, preventing the reproduced false alarm after external writes without repair or suppression of genuine corruption. See the [follow-up evidence](docs/CORE_CLI_MANUAL.md#verification-and-count-follow-up).

### Upgrading existing installations

- Update each installed adapter/package and restart its host (updating one adapter does not replace separately installed CLI/core/UI copies; the CLI brings its own core/UI dependencies):
  - `nmnm-pi` needs an adapter update
  - `nmnm-opencode` needs its plugin updated with server/TUI entries aligned
  - `nmnm-claude` needs both marketplace refresh and installed-plugin update
  - `nmnm-codex` checkout installations require a checkout update, then separate `npm ci`, `npm run validate`, and `npm run codex:update` commands, followed by a Codex restart. Prepared-artifact installations need the complete refreshed artifact at the stable registered path. Existing direct registrations and hook trust remain unchanged; former marketplace installations require the documented migration.
- No manual database migration, export/import, FTS rebuild, settings change, or pin reset is required. Each store installs or upgrades the optional index on its next writable open; read-only use remains compatible without it. The first build or replacement may take extra time and disk space on large stores. No dummy memory or repair command is needed.
- See [updating existing installations](README.md#updating-existing-installations) for details. Registry installs require the updated packages to be published; pulling source alone does not refresh dependencies or installed caches.

### Development

- Added deterministic disposable-store [benchmarks](packages/nmnm-core/bench/README.md) and a proposed labeled retrieval corpus.
  - Root README and core/CLI manual now summarize measured improvements, with detailed methodology and a durable measurement snapshot in the manual's evidence section. Benchmark evidence does not establish improved semantic retrieval or automatic adapter context selection.

### Validation

- Follow-up root and frozen validation passed 603 tests: 597 passes and six expected skips. Standalone packages, 137 focused tests on each of three Node/SQLite runtimes, all five fresh `nmnm-pi` compatibility lanes, and disposable `nmnm-codex` dependency preparation passed. The shipped high-severity audit gate passed with four existing moderate advisories.

## 0.9.2 - Adapter compatibility, bugfixes, and CI updates

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.9.2 |
| `@openlines/nmnm-opencode` | 0.3.2 |
| `@openlines/nmnm-pi` | 0.4.8 |

### Fixed

- `nmnm-opencode` V2 browser reads retry typed RPC-readiness failures with bounded attempts, origin checks, and disposal cancellation; mutations and unrelated failures never retry.
- `nmnm-pi` memory browsers stop at the core offset limit and show narrowing guidance instead of offering a next page that fails retrieval.

### Changed

- Clarified primary-only context injection, `nmnm-opencode` V1/V2 browser boundaries, and native verification limits.
- Shared `validate.yml` now owns repository/UI gates and Pi/OpenCode matrices for CI and releases; `release.yml` reuses it with tag/changelog checks before publishing.

### Validation & CI

- `nmnm-opencode` checks cover V1 1.19.0 and V2 2.0.29/2.3.0, requiring unskipped native coverage, connected routing, and V2 live TUI reload without provider credentials.
  - OpenCode 2.3.0 checkout/tarball checks passed on Node 26.13.0: native tools/RPC, rendered browser/reload, Bedrock recall/continuation/compaction, and concurrent child-session isolation
  - Added opencode-compatibility validation to CI

## 0.9.1-tests-ci

### Tests and CI (no adapter/package bump needed; repo-only change)

- Added Pi real-runner lifecycle and project-trust coverage across the compatibility matrix, preserving the 0.87.0 floor.
- Added controlled SDK/Anthropic threading regressions for transient context refresh/removal, continuation fallback, and cache-warming replay isolation.
  - Hosts before the Pi 1.5.1 feature introduction explicitly skip these tests; current-host CI rejects skipped, empty, or missing threading coverage. Fake HTTP/SSE responses require no credentials or live model requests.

## 0.9.1 - Pi adapter v1.5.0 compatibility and browser safety

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.9.1 |
| `@openlines/nmnm-pi` | 0.4.7 |

### Changed

- Locked Pi host to 1.5.0, added CI patch line while kept 0.87.0 floor and existing matrix lanes.
- Updated `nmnm-pi` guides, architecture refs, and agent docs to include terminal-safe display, browser selection, and renderer validation.

### Fixed

- `nmnm-pi` schema-conversion tests validated accepted/rejected inputs instead of exact schema, supporting Google-style single-value enums. Included host-validator coverage for canonical args, rejects, coercion, nullable patches, and transcript immutability.
- `nmnm-pi` browser pagination preserved numeric focus index and clamped fallback, preventing render failures on concurrent removals.
- `nmnm-pi` browser/list showed escaped terminal controls without altering canonical content; scrolling kept selection visible, and dialogs numbered rows for disambiguation.

### Validation

- `nmnm-pi` adapter suite passed 122 tests against Pi 0.87.0, 0.87.1, 0.99.2, 1.2.0, and 1.5.0, maintained the 0.87.0 floor.

## 0.9.0 - Codex adapter MCP redesign

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.9.0 |
| `@openlines/nmnm-codex` | 0.3.0 |

### Changed

- Replaced `nmnm-codex` shell runner and marketplace delivery with direct registration of four native stdio MCP tools. The previous invocation interface is removed without compatibility shims; existing databases remain compatible and core, CLI and UI are unchanged.
- `nmnm-codex` direct MCP launcher binds memory to the actual session directory without manual project-path exports. It preserves original-store/provenance semantics and soft-only removal, and bounds retrieval previews and lossless full-record paging.
- `nmnm-codex` preparation and packed-artifact validation cover the complete locked production runtime tree. Updates prepare stable files and require a restart without invoking Codex or changing user registration. The development MCP client is excluded from distribution.
- `nmnm-codex` supports native JSONC context budgets, project/user precedence, merged autoretention rules and actual prompt-based reinjection through trusted user context hooks. All memory writes remain MCP; lifecycle failures do not block Codex.
- `nmnm-codex` reuses opt-in Logslines diagnostics with connection-stable configuration, bounded pre-handler validation and sink-failure isolation.

### Validation

- Independently installed and copied `nmnm-codex` artifacts pass direct stdio 4Rs and context-hook checks, including logging off/on/failed-sink and native JSONC cadence. 
  - Native Codex CLI 0.166.0 accepted normal hook trust review
  - A local deterministic provider fixture completed 14 project/global calls with an explicitly approved disposable removal policy. Default noninteractive removal rejection preceded adapter execution/logging.
- Concurrent native sessions verified workspace isolation, Unicode record paging, complete rule precedence/merging, bounded context, actual prompt cadence, reload/restart behavior and session cleanup.

## 0.8.5 - Core and CLI storage safeguards

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.5 |
| `@openlines/nmnm-core` | 0.3.2 |
| `@openlines/nmnm-cli` | 0.4.2 |
| `@openlines/nmnm-ui` | 0.1.2 |
| `@openlines/nmnm-pi` | 0.4.6 |
| `@openlines/nmnm-opencode` | 0.3.1 |
| `@openlines/nmnm-codex` | 0.2.3 |
| `@openlines/nmnm-claude` | 0.2.3 |

Registry core consumers use `^0.3.2`; CLI uses UI `^0.1.2`. Claude `0.2.3` instead ships checked generated core/logging runtimes, removing the unpublished-core dependency from PR validation and copied installs. Its external-only registry lock is regenerated with MCP SDK `^1.32.2` and Zod `^4.6.7`.

### Changed

- `nmnm-claude` runtime generator now checks/builds four artifacts, including core and self-contained logging with version/license stamps.
  - Copied plugin validation runs the full core contract against the deployed bundle, Claude tests, and stdio MCP/management smoke without registry core.
- `nmnm-codex` added `npm run codex:prepare` for first-time setup: refresh stale runtimes and copy physical core/parser dependencies without an installed Codex plugin.
  - README/manual now distinguish preparation, first installation, and existing-installation refresh; validation remains a separate command.
- Made active guides version-neutral: manifests, locks, and this changelog own release versions and pins. Feature introductions, significant/breaking changes, runtime/host requirements, and version-qualified test evidence retain meaningful version labels. Updated Claude runtime/pin guidance and OpenCode V1/V2 browser registration.
  - Architecture and sequence diagrams now include Claude adapter's generated runtime paths

### Fixed

- `nmnm-cli` import rejects malformed UTF-8 bytes before opening the destination, preventing silent replacement of corrupted text.
- `nmnm-cli` readable fields and stderr escape terminal controls; JSON/JSONL escape C1 controls while preserving parsed content and canonical stored values.
- `nmnm-core` verification reports stored IDs, content, kinds, scopes, namespaces, and tags that require normalization instead of approving noncanonical records.
- `nmnm-core` permission verification uses SQLite's effective database filename, detecting unsafe WAL/journal/shared-memory permissions through file and directory symlink aliases.
- Fixed `nmnm-codex` `npm run codex:update` failing with `Cannot read properties of undefined (reading 'files')` for package name-keyed `npm pack --json` output, per raised [issue#30](https://github.com/linellazatin/nanomneme/issues/30) (fix commit `7342ae0`).
  - All three pack paths normalize array/keyed output and reject invalid JSON, missing/duplicate packages, version mismatches, and malformed/unsafe filenames or file lists before use.
- Refreshed compatible root resolutions for body-parser `2.4.0`, fast-uri `3.1.9`, Hono `4.13.14`, ip-address `10.7.5`, and required qs `6.16.1`.
  - `nmnm-claude` separate frozen lock already contains the patched dependencies and audits clean.
- Added temporary root-only overrides for OpenCode's Zod `4.6.7` and Effect's TOML `5.0.1`. Independently installed adapters do not inherit them; an upstream dependency fix remains required for those installations. Host dependency floors are unchanged.

## 0.8.4 - Pi adapter memory contracts strengthened

Prepared for publication; no publishing is performed by checkout updates.

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.4 |
| `@openlines/nmnm-pi` | 0.4.5 |

### Changed

- Enabled Pi autoretention guidance includes minimal creation and original-store patch instructions. Additional text shares the existing injection budget; defaults and policy precedence are unchanged.

### Fixed

- Pi adapter retain tool schemas now expose supported kinds/scopes, score bounds, slug and timestamp formats, and create-versus-patch semantics before execution, without changing core storage behavior.
- Documentation distinguishes host-schema rejection before adapter logging from observed runtime failures and clarifies canonical model inputs, guidance budget cost, and prepared versus published package versions.

### Validation

- Five fresh synthetic Pi 1.3.0 sessions with `amazon-bedrock/global.openai.gpt-6-luna` each succeeded on the first retain call, with no retries or post-write reads. The global patch used one pre-write recall. This single-model sample does not establish universal reliability or semantic categorization.

## 0.8.3 - OpenCode V2 adapter port

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.3 |
| `@openlines/nmnm-opencode` | 0.3.0 |
| `@openlines/nmnm-pi` | 0.4.4 |

### Changed

- `nmnm-opencode` added V2 memory tools, per-session transient context, and a model-free terminal browser while preserving bounded V1 support. Native baselines are V1 1.19.0 and V2 2.0.29, not all versions allowed by the legacy API dependency.
- `nmnm-opencode` V2 browser operations use authenticated OpenCode RPC and the server's Node bridge. Changed locations reject stale selections; ambiguous mutations are not retried automatically.
- `nmnm-opencode` fixed V1 selection restoration and confirmation navigation.

### Fixed

- Pi adapter `0.4.4` caps memory browser content previews at 10 displayed lines, preserving metadata and actions without changing stored content.

## 0.8.2 - Pi adapter compatibility release for pi v1.2.0

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.2 |
| `@openlines/nmnm-pi` | 0.4.3 |

### Changed

- Pi adapter ignores custom-message agent starts introduced in Pi 1.2.0, preserving pending memory injection and user-prompt-only reinjection cadence. Older hosts without `messageType` retain existing behavior.
- Updated the development Pi host to 1.2.0; validation accepts stable patches in `~1.2.0` while main CI/release validation retain exact lockfile resolution and the dependency floor remains `>=0.87.0`. Added regression coverage for custom starts, queued refreshes, compaction, and cadence.
- Added a separate blocking Pi compatibility matrix for `0.87.0` and latest stable patches in `~0.87.0`, `~0.99.0`, and `~1.2.0`. Adapter suites passed locally on 0.87.0, 0.87.1, 0.99.2, and 1.2.0; live-provider and rendered-TUI behavior remain outside these checks.

## 0.8.1 - Workbench correctness and web standards

Workbench bug fixes, accessibility improvements, and cross-browser validation. No feature expansion; core and adapter versions remain unchanged. Publication remains a separate maintainer action.

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.1 |
| `@openlines/nmnm-ui` | 0.1.1 |
| `@openlines/nmnm-cli` | 0.4.1 |

### Fixed

- UI preserves launch credentials across skip-link and anchor reloads instead of treating navigation fragments as credentials.
- Lists return to a valid page after removal, purge, or expiry changes shrink the result set.
- Unapplied filters remain staged; refresh, pagination, store changes, and mutation refreshes use the last applied filters.
- Keyboard focus returns after requests and rerenders. Mobile inspection focuses the detail heading; Back returns to the selected row.
- Focused controls remain clear of fixed chrome without moving pointer targets during clicks.
- Corrected stale publication wording; installed users receive fixes after UI `0.1.1` and CLI `0.4.1` are published.

### Changed

- Added a top-level heading and supported picker grouping; strengthened enabled input boundaries in both themes.
- Documented a WCAG 2.2 AA maintenance target, required manual checks, and automated coverage limits. The web standards guide ships with UI.
- CLI `0.4.1` pins patched UI `0.1.1`; core remains `0.3.1`.

### Validation

- Added disposable-store regressions for credential reloads, shrinking pagination, staged filters, keyboard/mobile focus, semantics, control contrast, and narrow layouts with text-spacing overrides.
- CI and tagged releases require Chromium, Firefox, and WebKit workflow/regression checks. A single pinned Playwright container replaces per-engine APT/browser provisioning, avoiding the observed Azure mirror stall.
  - Chromium uses the headless shell; Firefox/WebKit remain headless full builds.
  - Setup and suite steps are bounded, all engines are attempted, and any suite failure blocks release.
  - Development-only axe-core scans five workbench states in both themes; engine-qualified screenshots and accessibility reports are retained for 7 days.

## 0.8.0 - Experimental workbench UI, logging organization, and dependency fixes

Experimental memory review UI, consistent Logslines bindings and build/package organization, automated maintenance and validation, core/adapter patch releases, and dependency audit fixes. Core memory functions and the public logging import remain compatible.

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.8.0 |
| `@openlines/nmnm-core` | 0.3.1 |
| `@openlines/nmnm-ui` | 0.1.0 (new), experimental, prepared for publication |
| `@openlines/nmnm-cli` | 0.4.0 |
| `@openlines/nmnm-pi` | 0.4.2 |
| `@openlines/nmnm-opencode`, `@openlines/nmnm-claude`, `@openlines/nmnm-codex` | 0.2.2 |

### New

- Experimental `nmnm-ui` foreground workbench with loopback HTTP, a per-launch credential, locally served assets, and Openlines light/dark styling. No daemon, framework, frontend build step, or additional runtime dependency.
- Header shows the installed UI version; website-matched sun/moon icons, fixed header/footer, and one Add store button for authenticated local database selection.
- Store trash icons unregister stores and close their workbench connections without deleting databases; re-added stores open read-only. The memory list scrolls independently after five preview rows, with existing 50-record pagination retained.
- Stores can collapse or expand with a keyboard-accessible title control; its added-store count remains visible in both states and updates on addition/removal.
- UI README includes five screenshots of initial launch, store selection, combined filters, editing, and lifecycle cleanup using disposable sample memories.
- Explicit project/global/custom stores and source-harness filtering; Active, Expired, and Removed views; literal content search, structured filters, and 50-record pagination with store-qualified identities.
- Read-only defaults and per-store editing authorization; changed-field edits, expiry changes, confirmed soft removal, restoration, and separately confirmed purge. Scope and provenance remain read-only.
- Unsaved-draft protection, serialized browser operations, stale-record checks, disposable-store tests, and a rendered Playwright suite. Removal/purge clears selection and resets the detail pane.
- CLI bundles core/UI as regular dependencies and loads UI dynamically through `nmnm ui`. `--port`/`-p` selects a port; `--no-auto`/`-na` suppresses default browser opening; `--help`/`-h` and `--version`/`-v` report UI help/version. Opener failures preserve the running server and printed URL. CLI/UI require Node 22.19+.
- `nmnm --version`/`-v` prints installed CLI, core, and UI versions without starting UI or opening storage.
- Opt-in UI Logslines diagnostics: edit/expiry/restore use the shared `retain` observer, remove/purge use `remove`, and general request/launcher/captured-browser errors emit `ui.error`. Successful reads/navigation, empty patches, and canceled actions stay quiet; mutation errors emit once.
- UI settings are reread per mutation/error attempt. Browser error reports are authenticated, bounded, and best effort; raw error messages remain unredacted.
- UI's build-only `src/ui-logger.js` sits beside `src/ui-logging-runtime.generated.js`; explicit runtime package contents exclude the build source. Installed-tarball checks cover UI emission and source exclusion. Release tooling publishes core, UI, then CLI.
- Registration/editing authorization verifies existing Nanomneme schema and SQLite integrity read-only. Unrelated SQLite files and incomplete lookalikes fail without creation or migration.
- Lists/details use full canonical exports; timestamp conflict checks are separate from mutation. Expired memories cannot be soft-removed. Creation, bulk operations, transfer, repair, adapter settings/pins, and shared general-error emission remain future features documented in UI's README.

### Refactored

- Claude copied marketplace installs now include a registry-only npm lockfile resolving published core `0.3.0` under `^0.3.0`, independently of checkout core `0.3.1`. Core publication does not refresh this lock automatically; a later reviewed lock update and plugin version increase are required.
- Added read-only `npm run validate` for generated-output checks/full tests, shipped-dependency audit, and standalone package validation. CI/release use the same command, retain the informational full audit, and preserve release tag checks and publication order. Validation never repairs tracked artifacts or refreshes plugins.
- Added `npm run codex:update` for existing enabled local installations: refresh stale bundles, prepare only physical core/parser dependencies, compare same-version content changes, conditionally reinstall, and verify the cache. Respects `CODEX_HOME` and reports reload requirements. Extracted preparation preserves unrelated dependencies and removes obsolete managed files; `--prepare-codex` remains compatible. Disabled plugins remain untouched.
- Added `npm run logslines:update -- <exact-tag>` to coordinate validated upstream snapshot/provenance and shared release-pin updates, logger generation, repository tests, and standalone package checks. The reviewed pin now lives in `shared/fixtures/logslines-release.json`; offline checks detect source/provenance/fixture drift and package checks exclude the fixture from distributions. Focused external commands remain available.
- Added `npm run logslines:build`: check both runtimes, regenerate only stale outputs, recheck, and validate standalone logging packages. `--fast` explicitly skips package validation; outcomes distinguish current, updated, validated, and failed. The import-safe generator builds both targets before writing, resolves a stable build root, and gives read-only checks distinct stale/failure exit codes.
- Core, adapter, CLI, and UI bindings consistently use `src/logslines.js`. Core preserves `@openlines/nmnm-core/logging` and `createMemoryLogger`; its generated runtime and memory implementation are unchanged.
- CLI binding construction is extracted from its executable and included in its package; command observation still includes output completion.
- One `scripts/build-logger.js` command builds/checks both logging targets. Shared implementation and generated suffixes are retained.
- Core `0.3.1` and adapter patch releases cover binding refactors, metadata, and documentation. All consumers pin core `0.3.1`; private Claude/Codex adapters retain local/plugin distribution.
- OpenCode declares its tested host dependency floor as `@opencode-ai/plugin >=1.18.15`; the lock retains 1.18.15 while fresh installs may resolve newer versions.
- Installed-tarball checks verify enabled success/failure logging across core, CLI, and every adapter. Documentation and the repository guide align file roles, build commands, diagnostics, packaging, and limitations.

### Fixed

- Agent-facing tool/management guidance identifies explicit CLI or UI workbench purge controls. Claude's memory skill distinguishes deterministic subprocess output from the model-mediated slash-command relay.
- Pi, Claude, and OpenCode render enabled autoretention guidance before memory indexes, preserving total budgets and omitting empty indexes.
- Claude disabled reinjection reads settings only and leaves session state untouched. Enabled hooks build memory context only on cadence, advance through context failures, and recover unusable prompt counters; settings failures remain silent without state changes.
- CLI and Pi/Claude/OpenCode retain paths trim and validate scope before store selection; invalid scopes no longer create stores, and padded values cannot bypass CLI route checks or misroute adapter writes.
- Pi metadata and retrieval score filters use explicit tool schemas instead of empty schemas, preserving JSON-object/null metadata and exact/range/null score filters. Regression tests cover provider conversion, routing, and trust checks.
- Store removal restores keyboard focus to Add store after the workbench leaves its pending/inert state.
- Updated MCP SDK from `1.30.0` to the patched `1.31.0` and raised Claude's dependency floor to `^1.31.0`, resolving audit advisory `GHSA-6qxp-vccf-f47h`. Claude uses the SDK's stdio server, outside the advisory's HTTP OAuth-client path; the shipped audit still enforces the patched dependency.
- Resolved `proxy-addr` to `2.0.8` and `brace-expansion` to `5.0.12`. Pi `1.0.4` no longer ships the blocking shrinkwrap; full and production-only audits report zero vulnerabilities.
- Corrected stale repository guidance about the Pi shrinkwrap blocker and logging build/artifact boundaries.
- Corrected Claude/OpenCode management help to describe unqualified pinning as unambiguous store resolution, and separated OpenCode's historical provider probes from current checkout validation.

### Validation

- Standalone validation now checks Claude manifest/lock consistency and registry-only exact resolutions, performs a frozen installation with an isolated cache and disabled lifecycle scripts, audits that tree, runs the full Claude adapter suite against locked core `0.3.0`, and exercises stdio MCP 4Rs and management CLI behavior. Native Claude automatic cache installation remains a separate check.
- CI and tagged releases run the same rendered desktop/mobile Chromium job with pinned Playwright, a 15-minute timeout, and screenshot artifacts retained for 7 days. Publishing requires both repository validation and rendered UI success on the tagged checkout. Release validation extracts required changelog notes before publishing and forwards them to GitHub Release creation.
- Refreshed the repo-local Pi host/TUI baseline to `1.0.4`; tested minimum host compatibility remains `>=0.87.0`.
- Full suite, installed-package checks, disposable-store adapter/CLI simulations, and desktop/mobile Chromium checks passed after the refactors. Native Pi RPC initialization and Claude MCP transport were exercised; OpenCode ran under Bun and Codex through its installed-cache runner. Provider calls, interactive harness TUIs, and native Claude/OpenCode/Codex hook registration remain unverified.

## 0.7.0 - Core and CLI hardening

### Updated components

| Component | Version |
| --- | --- |
| Repository | 0.7.0 |
| `@openlines/nmnm-core`, `@openlines/nmnm-cli` | 0.3.0 |
| `@openlines/nmnm-pi` | 0.4.1 |
| `@openlines/nmnm-opencode`, `@openlines/nmnm-claude`, `@openlines/nmnm-codex` | 0.2.1 |

### Fixed

- Punctuation-only search returns no matches with explicit relevance ordering; invalid selectors still reject.
- Claude/OpenCode unpin resolves targets from pin files, allowing cleanup of removed, expired, and missing memories without database access; unqualified pins in both stores remain ambiguous. OpenCode browser unpin also handles inactive targets.
- Claude/OpenCode pin mutations lock the complete read-modify-write and atomically replace private files. Competing writers fail with a retry message; crash-left locks require explicit recovery after all writers stop.
- Short temporary names preserve valid long database/export filenames. Text validation rejects unpaired Unicode surrogates before SQLite replacement; valid pairs remain intact.
- Export rejects source journal/WAL/shared-memory paths and existing aliases before opening storage or replacing output.
- Concurrent first-use writers atomically publish complete private stores without overwriting another creator; failed initialization publishes no partial store. Requires same-filesystem hardlinks.
- Import and verification reject null metadata; numeric ranges reject inherited operator names.
- New POSIX databases/directories request `0600`/`0700`; private exports preserve stricter owner permissions. Verification reports unsafe database/sidecar mode bits without changing permissions; excludes ACLs and Windows.
- Transactional target reads preserve unrelated concurrent patches and each patch's committed result. Rows, tags, and FTS commit atomically; reads use per-database snapshots. Lock timeout: five seconds, no automatic retries.
- Search supports Unicode, Boolean expressions, phrases, prefixes, bounded groups, and FTS5 NEAR. Malformed syntax falls back to literals, retaining operator words; punctuation-only queries return no matches. Storage errors remain unmasked.
- Patches/restores/soft removals preserve creation time and strictly advance per-record update time under frozen/backward clocks. Imports preserve timestamps; expiry/purge use wall-clock time. Timestamp exhaustion fails atomically.
- Writes enable SQLite `secure_delete` and transactional FTS5 `secure-delete`. Purge atomically removes rows, tags, and live FTS, including expired/removed records. Protection covers subsequent deletion remnants, not historical data, WAL/journals, reader snapshots, backups/exports, or device copies; no automatic cleanup or forensic-erasure guarantee.

### Changed

- CLI/adapters pin core `0.3.0`; Claude/Codex manifests match package versions. Adapter APIs and engine floors are unchanged.
- Pi against core/CLI hardening: added tool-boundary coverage for Unicode search/validation, unsupported numeric-range operators, private first-use storage, and monotonic patch/restore timestamps. No tool-handler runtime change was needed.
- OpenCode against core/CLI hardening: added Node-bridge coverage for Unicode search/validation, invalid metadata and numeric-range operators, private project/global first-use storage, and handler coverage for monotonic patch/restore timestamps. No tool-handler runtime change was needed.
- Claude against core/CLI hardening: added tool-handler coverage for Unicode search/validation, malformed text, invalid metadata and numeric-range operators, null-metadata patch normalization, private project/global first-use storage, and monotonic patch/restore timestamps, plus management-CLI coverage for Unicode/structured search and malformed-query errors. No tool-handler runtime change was needed.
- Aligned manuals/READMEs with runtime contracts, adapter behavior, and manual import validation/guarantees. Diagnostic errors remain unredacted; review logs before sharing.
- Documented FTS5 requirements: official macOS arm64 Node.js 22.13.0 lacks FTS5; 22.19.0 is tested. Prepare Codex's physical core bundle before marketplace reinstall/reload.

## 0.6.0 - Shared Logslines diagnostics

### Updated components

| Component | Version |
| --- | --- |
| `@openlines/nmnm-core` | 0.2.0 |
| `@openlines/nmnm-cli` | 0.2.0 |
| `@openlines/nmnm-pi` | 0.4.0 |
| `@openlines/nmnm-opencode` | 0.2.0 |
| `@openlines/nmnm-claude` | 0.2.0 |
| `@openlines/nmnm-codex` | 0.2.0 |

### New

- `@openlines/nmnm-core` added the `nmnm-core/logging` export, one shared catalog/observer/runtime, and JSONC configuration.
  - Logging defaults off; `~/.local/share/nanomneme/config.jsonc` sets the default and user-level adapter `nmnm.jsonc` overrides it.
  - Project settings cannot enable it; invalid applicable logging configuration disables that caller.
  - Preserved the closed `logslines/v1` envelope, empty attributes, closed error schema, per-component private JSONL files, and original operation results/errors. No database, pin, or historical log migration is needed.
  - Context hooks, internal reads, navigation, and canceled actions remain unlogged.
- `@openlines/nmnm-cli`, `@openlines/nmnm-claude`, `@openlines/nmnm-opencode`, and `@openlines/nmnm-codex` added explicit operation diagnostics.
  - Added CLI coverage for maintenance and transfer completion.
  - `@openlines/nmnm-opencode` bridge spawn failures emit one host-side `failed` record from the Bun plugin (the bridge provably never ran), carrying the spawn error verbatim; ambiguous post-spawn transport/parse failures remain outside coverage to avoid contradicting a bridge-logged outcome.
  - Added Codex session correlation using `CODEX_THREAD_ID`, falling back to `CODEX_SESSION_ID` or null for `session_id`; model request fields cannot select the session ID.
    - Added `--prepare-codex` to the package checker for local marketplace installs. It copies verified physical core/parser dependencies into the adapter before Codex caches it. Root workspace links alone do not provide dependencies to the cached plugin.
    - Added host-correlation regression coverage for thread/session precedence, fallback, blank or invalid values, host lookup failures, and ignored request-supplied session fields.
- Added offline conformance checks against the pinned Logslines schema and isolated tarball checks for shipped imports and Codex's bundled parser. No runtime Logslines fetches or telemetry.

### Changed

- Refreshed the Pi development host to `@earendil-works/pi-coding-agent` **v1.0.0** in the lockfile
  - Published compatibility range stays `>=0.87.0` and `MIN_PI_TUI` now floors at v1.0.0.
  - Re-assessed the v0.99.2 and v1.0.0 changelogs and host types: all Pi adapter tests pass on the v1.0.0 host; Pi 1.0.0 still pins dev-only `brace-expansion` 5.0.9 in its shrinkwrap.
- Migrated `@openlines/nmnm-pi` to the shared logger and retired its private runtime.
- Extracted Bun-safe `@openlines/nmnm-opencode` path helpers into `src/paths.js` so the Bun plugin host can load the sqlite-free `@openlines/nmnm-core/logging` subpath; the bridge client records spawn failures for logged operations (4R tools with host session correlation, `browser_*` mutations).
- Failed diagnostics now record the thrown error: `error.message` carries the underlying error message verbatim (previously the fixed catalog string), with derived `error.kind` (`validation`/`filesystem`/`timeout`, else `unknown`) and optional `cause_kind` (error class name).
- Extended Pi host-registry test coverage to execute a loaded tool definition, lifecycle injection, and the real Logslines sink.

### Fixed

- Fixed `@openlines/nmnm-claude` management CLI reporting "ID is ambiguous" for a missing memory ID targeted without a store; it now reports not found (logged as `not_found`), while an ID present in both stores still reports ambiguity and logs `blocked`.
- Claude adapter MCP server now reports the package version instead of a stale hardcoded `0.1.0`.
- Documented Claude session correlation as a host limitation: Claude Code exposes `session_id` only to hook stdin, not to MCP servers or the management CLI, so Claude diagnostic records keep `context.session_id` null; regression coverage pins this.
- Hardened Pi pin mutation serialization with same-directory locks and atomic replacement.
  - Locks are never reclaimed automatically, preventing stale-lock recovery from deleting a newly acquired lock and losing an update.
  - Crash-left locks require explicit operator removal after all writers stop; failed ownership and temporary-file cleanup still release the lock. A completed pin update that cannot finish cleanup reports a safe manual-recovery error and records a failed diagnostic carrying that error's message.
- Fixed CLI executable detection through npm symlinks and documented checkout linking; root workspace installation alone does not replace an older global CLI.

## 0.5.1 - Pi v0.99 host baseline refresh

### Changed
- Refreshed Pi development host to `@earendil-works/pi-coding-agent` **v0.99.1** in the lockfile. The compatibility range stays `>=0.87.0` (no v0.99-only API); `MIN_PI_TUI` now floors at v0.99.1 so the lockfile cannot fall back silently.
- `@openlines/nmnm-pi` **v0.3.1**: documentation and test baseline only, no runtime or memory-contract change.

### Verification
- Re-assessed against the Pi v0.99.0 and v0.99.1 changelogs and the installed host types: **NO BREAKING CHANGE** reaches `nmnm-pi`. All 97 Pi adapter tests pass on the v0.99.1 host, including the real extension-loader path and a `pi --mode rpc` load.

### Security
- Fixed both reachable `npm audit` findings in the lockfile: `fast-uri` 3.1.7 → 3.1.8 (GHSA-hrr3-gc8f-f4qj) and `ip-address` 10.7.0 → 10.7.2 (GHSA-j6r3-76f7-8jcv, GHSA-h3mg-xc3c-68pw). Each arrives only through the Claude adapter's `@modelcontextprotocol/sdk` tree (`ajv`, `express-rate-limit`); no published npm package ships either module, and Claude plugin users pick the patched copies up from the root lockfile.
- Residual high finding `brace-expansion` 5.0.9 (GHSA-q2hr-2g5m-vwhr, GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p; patched in 5.0.12) is dev-only and not fixable from this repo: Pi's published `npm-shrinkwrap.json` pins it inside `@earendil-works/pi-coding-agent`, so neither `npm update` nor a root `overrides` entry can move it. It appears in no published tarball. It clears when Pi bumps the pin.
- CI and release gates now block on the shipped tree (`npm audit --audit-level=high --omit=dev`) and report the full tree as an informational step, so the upstream dev-host pin stays visible without holding a release.

## 0.5.0 - Pi Logslines diagnostics

### Added

- `@openlines/nmnm-pi` 0.3.0 adds opt-in `logslines/v1` diagnostics for the model-facing retain, recall, retrieve, and remove tools. The shared logger and Logslines runtime are bundled into Pi; enable logging in global Pi settings. Each terminal 4R outcome carries the Pi host session ID when supplied, operation timing where meaningful, a stable event, and a normalized outcome.
  - Added dedicated Pi logger and tool-boundary regression coverage for successful, empty, not-found, blocked, and failed outcomes.
  - Added a complete Pi Logslines reference: the closed 12-field record shape, fixed service identity, session correlation, duration rules, event catalog, normalized failure shape, privacy boundary, append-only global Nanomneme JSON Lines file, and current scope.
  - Logging is contained so an emitter, sink, validation, serialization, or session-ID lookup failure does not alter model-tool memory behavior.
  - Pi session and tools share a lazy logger; `/reload` re-reads global logging settings without adding session records.
  - Browser Pin, Unpin, and confirmed soft Remove now emit one sanitized outcome (`ok`, `not_found`, or `failed`) per attempted action; navigation and canceled removal emit none. Browser messages name the memory action; the event identifies its origin.
  - Explicit `/memory` pin, unpin, and soft remove emit separate sanitized outcomes. Ambiguous removal is `blocked`, absent pins on unpin are `not_found`, and read-only commands emit none.
  - Logslines now ships as a checked-in `external/logslines/` source snapshot selected by upstream Git tag `v0.1.0`, replacing the sibling `file:` npm build dependency. Maintainers explicitly validate or refresh the snapshot; CI and Pi installation do not fetch it, and the generated Pi runtime includes its MIT attribution.
  - Hardened `logslines` diagnostics storage with an owner-only `logs/` directory and owner-only JSONL files, tightening existing logs on first use. 
    - Added SHA-256 provenance for the checked-in logslines source; maintainer checks compare the snapshot with the selected upstream release, and offline pinned-hash checks run in CI.

## 0.4.0 - Codex adapter prototype

### New
- Added `@openlines/nmnm-codex` 0.1.0, an MCP-free macOS/Linux Codex plugin prototype with a direct `nmnm-core` JSON runner for retain, recall, retrieve, and soft remove.
- Added bounded project-first/global-second SessionStart context, with a trusted read-only hook that fails without injecting context.
- Added `.agents/plugins/marketplace.json` for Codex local deployment; npm publication is deferred for now.

### Changed
- Raised the Pi development baseline to `>=0.87.0` and refreshed the lockfile to Pi 0.87.1.
- Updated nmnm-claude package name to match @openlines tagging.


## 0.3.4 - Literal search-term hardening

- `@openlines/nmnm-core` 0.1.1: `retrieve` search terms are normalized so ordinary text — hyphenated
  names, `key:value` pairs, URLs, `node.js`, `v1.2.3`, `C++`, `C#`, `50%`, and other punctuation — is
  matched literally instead of raising `invalid FTS5 query` or being misread as FTS5 column filters.
  `AND`/`OR`/`NOT`/`NEAR` still work in infix position, quoted phrases and balanced parentheses are
  preserved, a trailing `*` acts as a prefix, and dangling operators, stray quotes, or punctuation-only
  queries degrade to literal text or an empty result rather than erroring.
- `@openlines/nmnm-cli` `retrieve` joins unquoted words into a single query, so `nmnm retrieve node js`
  is read as `node js`.
- `@openlines/nmnm-cli` 0.1.1, `@openlines/nmnm-opencode` 0.1.1, and `@openlines/nmnm-pi` 0.2.1 all repin
  `@openlines/nmnm-core` to 0.1.1, carrying the fix through their
  model-visible `retrieve_memory` tools.
- `@openlines/nmnm-opencode` text clutter clean-up in memory browser status view

## 0.3.3 - Pi adapter trust and host hardening

- Release bumped adapter and dependency version `@openlines/nmnm-pi 0.2.0` for `Pi 0.87.0` and `Node.js 22.19+`.
- **Limit automatic context to global memory in untrusted projects** without reading project settings,
- Load the adapter through Pi's real extension loader in an isolated regression test.
  pins, or SQLite data; reject model-facing project operations while keeping global tools and explicit
  user `/memory` project commands available.
- Bound model-visible Pi tool JSON to `50 KiB`; oversized successful results return valid summaries
  without truncating canonical stored memories.
- Honor configured `tui.select.*` browser keybindings while retaining `h/j/k/l` navigation aliases.
- Keep structured prompt-section migration deferred pending a separate behavior and cache probe.

## 0.3.2 - Pi adapter agent release 0.87.0 compatibility hardening

- Re-verified `@openlines/nmnm-pi` (0.1.9) against Pi 0.87.0; the 0.87 lifecycle, session, context,
  and `shouldStopAfterTurn` changes did not intersect the adapter surface.
- Aligned the Pi adapter dev/test baseline to `@earendil-works/pi-tui` 0.87.0 and added a host-surface
  smoke test that floors the loader-provided `pi-tui`/`typebox` surface at 0.87.0.

## 0.3.1 - Pi adapter browser UX updates

- `Status` separates effective `autoretention` from last-injection metadata.
- Omit IDs from Pi browser list rows; selected-record details retain the canonical ID.

## 0.3.0 - OpenCode adapter

- Add `@openlines/nmnm-opencode` (`0.1.0`) with the four memory tools, adapter-owned pins, and
  the model-free `nmnm-opencode` CLI. New records carry `metadata.source: "opencode"`; reads do
  not create stores and removal is soft-only.
- Support Bun-hosted plugins through a short-lived Node bridge; inject the bounded memory index
  per request via `experimental.chat.system.transform`, failing safe on errors.
- Add the optional model-free TUI browser (`tui.js`, `tui.jsonc`, **ctrl+alt+m**) with
  Status/All/Project/Global tabs, source filtering, pin/unpin, confirmed soft removal, and
  project/global browsing. Detail rows show Tags, Namespace, Kind, Importance, and Updated;
  Back stays in-browser and restores the prior list selection.
- Document and test the adapter, bridge, CLI, tools, TUI, and OpenCode 1.18.31 provider smoke.

## 0.2.3 - Pi adapter memory browser enhancements

- Replaced interactive Pi adapter memory browser with custom TUI menu: `Status`, `All`, `Project`, and `Global` tabs switch with left/right arrows.
- Publish the Pi adapter as `@openlines/nmnm-pi`.
- Keep project memory indexing and default listing available on Windows, where global storage is unsupported.
- Keep native and TUI memory browsers open after an invalid FTS search, reporting the validation error instead.

## 0.2.2 - Source filtering

- Add core `retrieve({ source })` filtering.
- Add Pi `all`/`pi` source controls to browse and list.
- Add Claude Code `--source all|claude-code` to list and search.
- Align standard retain routes for matching project/global store; require explicit scope for CLI custom-database retains.
- Prepare public `@openlines/nmnm-core` and `@openlines/nmnm-cli` releases with audited,
  provenance-enabled GitHub Actions publishing, versioned GitHub Release notes.

## 0.2.1 - Harness provenance

### Added

- New Pi and Claude Code retains record their originating harness in `metadata.source`
  (`"pi"` or `"claude-code"`), and both bounded indexes display recorded source labels.

### Changed

- ID-based adapter patches preserve an existing source; records created before provenance
  tracking remain unlabeled.

## 0.2.0 - Claude Code adapter

### Added

- Add `nmnm-claude`, a Claude Code plugin: native `retain_memory`, `recall_memory`,
  `retrieve_memory`, and `remove_memory` tools over a local stdio MCP server importing
  `nmnm-core` directly. `remove_memory` is soft-only.
- Inject the bounded project/global index and optional autoretention guidance as transient
  `SessionStart` context; add disabled-by-default `UserPromptSubmit` reinjection.
- Reuse existing store/context semantics: project-first index, adapter-owned `nmnm-claude.json`
  pins, shared project `nmnm.jsonc` settings, global settings under `${CLAUDE_PLUGIN_DATA}`.
- Ship a `memory-guide` skill (`/nanomneme:memory-guide`) teaching the 4Rs and scope.
- Add a deterministic, model-free `/nanomneme:memory` command (and `bin/memory.js` CLI):
  `status`, `list`, `search`, `show`, `pin`, `unpin`, `remove`. Reads never create a store.

## 0.1.3 - Pi adapter memory browser + stricter soft-only removal

### Added

- Add a model-free native-dialog `/memory` browser with project/global/both paging, FTS text search, full record details, pin/unpin, and confirmed soft removal. Both browser entry points show the shared status card before opening; record details remain inside their action dialog so the card persists on return. Search and store selection remain above every record page for immediate access.

### Changed

- Make the model-facing Pi `remove_memory` tool soft-only; `purge` is now CLI-only.
- Show the exact current next-injection payload character count in `/memory status`, including enabled autoretention guidance, in an aligned shared status card.

## 0.1.2 - Pi adapter observability + reinjection enhancement

### Added

- Add `/memory status` lifecycle metadata for context: pending state, the current periodic policy, prompt count, aggregate details for the last injection, and the latest error; remains read-only and never exposes injected memory content.

- Add disabled-by-default periodic reinjection for long Pi sessions. 
  - Project/global JSONC settings select a positive prompt interval, defaulting to five when enabled
  - cadence reuses the bounded context and creates no automatic writes, workers, timers, or handoffs

## 0.1.1 - Pi adapter autoretention introduction

### Added

- Add opt-in `autoretention` rules in project and global JSONC settings. Enabled guidance uses the
  active model and `retain_memory`; global and project rules combine, while `never_persist` takes
  precedence.
- Validate settings and pins read-only at Pi session start. Configuration failures do not block Pi
  startup, and corrected files retry automatically on the next prompt.
- Rebuild and transiently inject the current index after successful Pi compaction or successful
  model/slash memory mutations; read and no-op removal paths do not trigger reinjection.

### Changed

- Inject bounded Nanomneme context through Pi's system prompt rather than a persistent custom
  session message. `/memory refresh` continues to request one next-prompt injection.
- Apply `injection_budget` to all transient Nanomneme context. Complete autoretention rules take
  priority over index rows and are never partially injected.

## 0.1.0 - Thin harness adapter for Pi coding agent (pi.dev)

### Added

- Add the Git-first `adapters/pi` package and root manifest; core and CLI behavior remain
  unchanged.
- Add Pi-native retain, recall, retrieve, and remove tools over `nmnm-core`, with
  project/global selection and canonical JSON results.
- Add project/global JSONC settings `nmnm.jsonc` and JSON pins `nmnm-pi.json`, bounded first-prompt index injection,
  recent-memory fallback, and `/memory` refresh, pin, unpin, and status controls. Reads
  never create stores.
  - Make `/memory list` project-first across both stores with store labels; require an explicit store when unqualified `/memory remove <id>` matches both.
  - Mark exact store pins with `*` in `/memory list` and truncate previews to 60 characters.
  - Validate the selected store before `/memory pin` writes; direct global-only IDs to the
  explicit global command.
  - Keep missing Pi stores absent for native recall, retrieve, and remove operations.
  - Keep slash removal soft-only; matching pins remain durable and become unresolved until explicitly unpinned.
- Add model-free paginated listing and reversible soft removal.

### Changed

- Stabilize recency-order regression coverage with explicit timestamps instead of timing.
- Rename the pin diagnostic from `stale` to `unresolved`.
- Pin the matching `nmnm-core` dependency and declare the TypeBox peer dependency; avoid
  the unsupported `workspace:` protocol.

### Documentation

- Add the Pi adapter manual and package quick start; make the root README the v0.1.0
  project index linked to the main and Pi manuals.
- Document Pi first-load behavior, settings/pin/SQLite file ownership, and the complete
  v0.1.0 JSONC template.
- Rename the core and CLI guide to `CORE_CLI_MANUAL.md`; use compact command, flag, and
  behavior tables in both user-facing manuals.

## 0.0.5 - 2026-09-06

### Changed

- Validate complete JSONL import input before opening or creating the destination database.
- Reject import records with unknown fields, non-canonical values, or `updated_at`
  earlier than `created_at`.
- Write file exports through a same-directory temporary file and atomic replacement,
  cleaning up the temporary file on failure.
- Add core `open(path, { readOnly: true })`; CLI `verify` and `export` now prevent
  database writes and migrations while `repair` remains writable.
- List maintenance command options completely in CLI help.
- Make verification detect unexpected columns and invalid timestamp ordering, and report
  unusable table shapes without throwing.
- Project canonical memory fields explicitly so schema additions cannot leak into public
  reads or produce JSONL that nanomneme cannot import.
- Accept `--` as the CLI end-of-options marker for positional content and queries that
  begin with `--`.

### Documentation

- Establish the developer-and-agent user manual structure, audience boundaries, and
  documentation ownership.
- Add installation, complete CLI reference, core lifecycle/API, schema ownership, and
  developer error-handling guidance to the user manual.
- Document deterministic agent commands, machine-readable output contracts,
  store-qualified identity, and exit/error handling.
- Add task-based export, import, exact-backup, verification, repair, and recovery
  procedures to the user manual.
- Complete the user manual with troubleshooting, validated examples, and links from both
  package READMEs.
- Clarify that `export` emits JSONL rather than accepting `--json`, and that FTS repair
  indexes non-removed expired records as well as ordinary active records.
- Complete the final v0.0.5 sweep with full tests, package installation smoke checks,
  dependency audit, documentation validation, and publication dry-runs.
- Define the supported transfer, empty-store restore, conflict-safe merge, and exact
  SQLite backup workflows; defer new backup and overwrite modes until proven necessary.
- Complete the portability documentation and v0.0.5 release verification.

## 0.0.4 - 2026-09-06

### Added

- Label every CLI retrieval result as `project`, `global`, or `custom`; readable rows show the store first.
- Add `retrieve --both` for project-first, then global retrieval; missing databases are treated as empty without being created.

### Changed

- Prefer higher-importance memories when FTS5/BM25 relevance scores tie; ID remains the final deterministic tie-breaker.
- Reject `--both` outside retrieval and when combined with `--global` or `--db`.
- Apply pagination once across the project-first `--both` sequence, sum store totals, and preserve duplicate IDs as separate source results.
- Validate `retrieve --both` selectors consistently when neither database exists.
- Reject export destinations that reference the source database directly or through a filesystem alias.
- Reject impossible calendar timestamps, malformed kebab-case slugs, and metadata values JSON would silently omit or coerce.
- Reject command-specific unsupported options and invalid command structures before opening or creating a database.
- Add publish-ready package metadata and restrict npm tarballs to runtime code, package documentation, and the MIT license.
- Reject non-JSON metadata instances and blank numeric CLI arguments instead of silently coercing them.

### Documentation

- Clarify FTS5 query semantics, relevance tie-breakers, and retrieval regression coverage.
- Record the approved phased contract for project-plus-global CLI retrieval.
- Audit CLI help and repository guidance for the completed multi-store behavior.
- Complete the v0.0.4 release-hardening audit, package installation smoke checks, and shipping guidance.

## 0.0.3 - 2026-08-27

### Added

- Transactional schema-version lifecycle checks and an explicit `verify` diagnostic.
- `nmnm verify` with readable and JSON reports; detected defects exit with status `1`.
- Canonical JSONL `export`/`import` with atomic validation and ID conflict checks.
- Explicit `repair --rebuild-fts` for rebuilding derived full-text rows.
- Add `nmnm --version` and `nmnm -v` CLI flags.

## 0.0.2 - 2026-08-25

### Changed

- Rename permanent removal mode from `hard` to `purge`, matching `--purge`.
- Expand readable retain and recall output; readable remove output now includes mode and timestamp.

## 0.0.1 - 2026-08-25

### Added

- SQLite-backed `nmnm-core` with retain, recall, retrieve, and soft remove.
- FTS5/BM25 retrieval, structured filters, normalized tags, and JSON metadata.
- `nmnm` CLI with readable output and `--json`.
- Local database defaults, explicit `--db`, tests, and operator documentation.
- Separate global persistence via `--global` at `~/.local/share/nanomneme/memory.db`.
- Restore soft-removed memories with `retain --id`; permanently delete with `remove --purge`.
- Enforced field conventions: UUID v4 IDs, canonical UTC timestamps, `project`/`global` scopes, and lowercase kebab-case namespaces and tags.
