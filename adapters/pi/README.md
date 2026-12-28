# @openlines/nmnm-pi

<div align="center">

[![nmnm-pi version](https://img.shields.io/npm/v/%40openlines%2Fnmnm-pi?label=pi&logo=npm&color=ffffe0)](https://www.npmjs.com/package/@openlines/nmnm-pi) [![nmnm-pi downloads](https://img.shields.io/npm/dt/@openlines/nmnm-pi?label=downloads&logo=npm&color=cb3837)](https://www.npmjs.com/package/@openlines/nmnm-pi)

[![gh release](https://img.shields.io/github/v/release/linellazatin/nanomneme?label=nanomneme&logo=github&color=ffffe0)](https://github.com/linellazatin/nanomneme)

</div>

Pi package for the [nanomneme](https://nanomneme.openlines.dev) SQLite memory adapter. It imports `@openlines/nmnm-core` directly and never shells out to the CLI.

## Features

- **Native memory tools:** model-invoked retain, recall, retrieve, and remove operations over `nmnm-core`; project operations require Pi project trust, while global operations remain available in untrusted projects. Model-visible JSON and codemode structured values share the same 50 KiB bound, with explicit summaries for oversized results. Tool annotations distinguish local reads from potentially destructive writes.
- **Opt-in Logslines diagnostics:** enable the default in `~/.local/share/nanomneme/config.jsonc`, or override `logging.enabled` in user-level Pi `nmnm.jsonc` and run `/reload` to apply changes. The shared lazy logger appends privacy-bounded `logslines/v1` outcomes for model-facing 4R tools, browser mutations, and explicit `/memory` pin, unpin, and remove commands to `~/.local/share/nanomneme/logs/nmnm-pi.jsonl`. Navigation, read-only commands, and canceled removal are not logged. The core dependency includes the shared generated runtime, so installation does not fetch Logslines source.
- **Project and global memory:** explicit store selection with canonical records and no custom database-path parsing.
- **Bounded automatic context:** transient autoretention guidance comes before the first-prompt memory index, sharing one configurable character budget; pinned index entries precede recent active fallback, with store and recorded-source labels, unresolved-pin reporting, and refresh after successful compaction or memory mutations.
- **Opt-in autoretention:** project/global JSONC rules guide the active model's `retain_memory` calls without a nested model, worker, or direct adapter write.
- **Adapter-owned configuration:** optional JSONC settings and separate JSON pin files, with project and global locations; pin mutations are serialized and atomically replaced.
- **Direct user controls:** `/memory refresh`, `status`, `list`, `remove`, `pin`, and `unpin` without model involvement; `status` reports injection state, autoretention, the effective index budget, current full-payload character count, and lifecycle metadata without exposing memory content.

  ![nmnm-pi status](docs/img/ss-memory-status.png)
- **Native memory browser:** `/memory` and `/memory browse` open a Pi TUI menu with `Status`, `All`, `Project`, and `Global` tabs. Record details use a native action dialog with a 10-displayed-line content preview (including a truncation notice when needed), preserving metadata and actions; returning preserves selection. Standard selection keys honor configured `tui.select.*` bindings; arrows and `h/j/k/l` support navigation. Non-TUI UI modes use native dialogs.

  ![nmnm-pi command](docs/img/ss-memory-command.png)

  ![nmnm-pi source](docs/img/ss-memory-source.png)

  ![nmnm-pi list all pi](docs/img/ss-memory-list-all-pi.png)
- **Readable list UX:** project-first combined listing, pagination, `[project]` and `[global]` labels, exact-store `*` pin markers, and 60-character previews. Store-tab selection scrolls with navigation and terminal resizing and remains valid after concurrent removals, including multi-page shrinkage; native dialogs number rows to distinguish identical previews. Rows omit IDs, which remain in details. Both browser modes stop at offset 1,000 (the page covering records 1,001–1,020) and prompt you to narrow search, source, or store when more results remain.

  ![nmnm-pi list all](docs/img/ss-memory-list-all.png)
- **Safety boundaries:** terminal-safe display of stored text, validated pin targets, serialized atomic pin updates, ambiguity-safe removal, soft-only slash removal, non-creating native reads, and durable unresolved pins.


### Project summaries and briefs

Pi passes completed `session_compact` text directly to core as a bounded `nanomneme/native-compaction-summary` project note. It adds no structured work/authorization claims or model call. Core renders shared historical briefs.

| Capability | Pi behavior |
| --- | --- |
| Manual summaries | Use shared CLI JSON add/update/remove commands in the project |
| Compaction autosummaries | Default-off `summary.autocapture.enabled` authorizes unattended capture, including headless use, independently of ordinary autoretention rules; trust, validation and replay checks remain |
| Briefs | Independently enable `brief.enabled` for startup and existing refresh/cadence delivery within context budgets |

See the [overview and matrix](https://github.com/linellazatin/nanomneme/blob/main/README.md#project-summaries-and-startup-briefs), [native capture contract](docs/PI_ADAPTER_MANUAL.md#native-compaction-checkpoints) and [manual JSON/lifecycle](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#project-work-summaries-and-briefs).

## Quickstart

>
> Requires Pi 1.0.0 or newer and Node.js 22.19 or newer (excluding Node 23, which lacks built-in FTS5). The adapter includes self-describing retain schemas and invocation guidance. Locked-host validation and a separate blocking compatibility matrix cover loading, tool schemas, and host argument validation; a weekly canary resolves the registry's latest stable Pi once and uses that exact version for the suite and failure alerts. See the [manual's compatibility boundaries](docs/PI_ADAPTER_MANUAL.md#boundaries) for tested hosts and the separate bounded live evaluation.
>

Load only one memory extension per Pi profile: `openpi-memory` and this adapter register the same `remove_memory` tool and `/memory` command. They can coexist on disk when only one is loaded.

Install it globally with Pi:

```sh
pi install npm:@openlines/nmnm-pi
```

From a repository checkout, load it for one run:

```sh
pi -e ./adapters/pi/extensions/index.js
```

To add this checkout as a project-local Pi package:

```sh
pi install -l "$(pwd)/adapters/pi"
```

- Settings and pins are adapter-owned files outside SQLite. First load creates neither: `nmnm.jsonc` is optional and user-authored; `nmnm-pi.json` appears after a pin change.
- Create in one `retain_memory` call with `{"content":"Use SQLite for storage."}`; omit `id` and unnecessary optional fields. Patch only a returned existing ID using its original scope. Retain schemas describe supported kinds, scope, 0–1 scores, slug syntax, and expiry format; successful retention does not require a follow-up recall.
- New retains record source `"pi"`; ID patches preserve source when metadata is omitted. Omit retain scope for project or use `scope: "global"`; scope is trimmed and validated before routing and trust checks. Metadata and retrieval score filters have explicit tool schemas. Text-search results include a transient numeric BM25 `score`; lower values rank first within one store. Oversized successful tool results return bounded JSON without changing stored content.
- Codemode calls return objects or `null` directly, not JSON strings; remove `JSON.parse` around memory-tool calls in existing scripts. Oversized results return the same bounded `truncated: true` summary as model-facing calls. Host validation, permission hooks, project trust and refresh still apply to nested calls; tools remain directly available by default.
- Untrusted projects use only global settings, pins, and memory for automatic context. Model-facing project operations are rejected; global tools and explicit user `/memory` project commands remain available.
- Optional autoretention guides the active model's `retain_memory` with a minimal creation example and safe patch/store reminders within the existing injection budget; disabled-by-default reinjection rebuilds context every five user prompts.
- Run `/memory` or `/memory browse` for the model-free browser. Left/right switches Status, All, Project, and Global tabs; store tabs have search/source controls, and details open in a native action dialog. `/memory status` shows an on-demand card.
- List, refresh, pin, unpin, and soft removal also have explicit subcommands. Browser and list support all records or Pi-source records. Adapter removal is soft-only; irreversible purge requires CLI or UI workbench action.

This Pi adapter includes tool-boundary tests for Unicode search and malformed-text rejection, numeric-range validation, private first-use storage, and monotonic patch/restore timestamps. The adapter delegates these guarantees to core; CLI maintenance and transfer operations remain outside its API.

See the [Pi Adapter Manual](docs/PI_ADAPTER_MANUAL.md) for npm, Git, and local installation, tools, JSONC settings, pins, list and removal controls, native-read behavior, reinjection, and transient index lifecycle.

New project databases receive a `.nanomneme/.gitignore` when absent; existing databases and ignore files are unchanged. See [store and Git safety](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#select-a-store).

`src/logslines.js` binds this adapter to core’s shared logging runtime; it does not contain a separate observer or generated bundle. See the [Logger manual](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#source-and-artifact-map) for file roles and build rules.

## Project startup briefs

Set `brief.enabled` to true in the existing user/project `nmnm.jsonc` to include a deterministic project handoff through existing context delivery. Default is off; project false overrides user enablement. Use explicit summaries saved with `nmnm summary add --file summary.json` or eligible compaction autosummaries already saved in the project, then preview `nmnm brief`. No transcript ingestion, global brief store or separate model is involved. The brief uses space left by ordinary context. See [configuration, timing and limits](docs/PI_ADAPTER_MANUAL.md#project-startup-briefs).

To remove a brief source, use `nmnm summary remove <id> --json` with its project summary UUID. Briefs have no separate stored ID; the next configured refresh/reinjection or new session renders the remaining eligible summaries, or no brief when none remain. Already-injected context is unchanged.

Opt-in `summary.autocapture.enabled` automatically saves eligible completed native compaction text, including headless operation, independently of ordinary autoretention rules. Trusted project routing, current capture enablement and the normalized 8192-byte payload limit are required; invalid, oversized or ineligible captures save nothing. No extra model call is made. See [native checkpoints](docs/PI_ADAPTER_MANUAL.md#native-compaction-checkpoints).
