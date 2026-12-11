# @openlines/nmnm-opencode

Requires **OpenCode 2.0.0 or later**. The native matrix covers the exact floor and later reviewed hosts, including connected browser routing and live TUI reload. Paid-provider and remote-machine acceptance are separate.

<div align="center">

[![nmnm-opencode version](https://img.shields.io/npm/v/%40openlines%2Fnmnm-opencode?label=opencode&logo=opencode&color=cb3837)](https://www.npmjs.com/package/@openlines/nmnm-opencode) [![nmnm-opencode downloads](https://img.shields.io/npm/dt/@openlines/nmnm-opencode?label=downloads&logo=npm&color=cb3837)](https://www.npmjs.com/package/@openlines/nmnm-opencode)

</div>

OpenCode adapter for [nanomneme](https://github.com/linellazatin/nanomneme): a server plugin that gives OpenCode native, observable memory tools backed by the shared nanomneme SQLite store, bounded transient memory-index injection during the session, and a model-free TUI memory browser. Memory is reusable across OpenCode, Pi, Claude Code, and other adapters; only the harness-facing surface differs.

## Features

- A native **server plugin** (`index.js`, delegating to `src/server-v2.js`) registers `retain_memory`, `recall_memory`, `retrieve_memory`, and `remove_memory`. Bun-hosted calls use the short-lived Node bridge (`src/bridge.js`) for SQLite access. No additional MCP server or daemon is introduced. New retains record `metadata.source: "opencode"`; patches preserve existing source when metadata is omitted. Among memory tools, only retain creates missing stores; eligible opt-in compaction capture can also create the project store. Removal is soft; purge requires the core CLI or workbench.
- **Bounded transient injection:** optional autoretention guidance precedes pins and recent memories. The primary session context hook resolves the session directory each time. Auxiliary title/generate requests have no additional memory hook; optional compaction capture uses a separate native hook. The next primary request receives a fresh index. `reinjection` stays inert; context is never persisted.
- A deterministic, model-free **management CLI** — `nmnm-opencode` (`status`, `list`, `search`, `show`, `pin`, `unpin`, `remove`).
- A model-free **terminal browser** on **ctrl+alt+m** provides Status/All/Project/Global, source cycling, pagination, pin/unpin, and confirmed soft removal. The browser uses authenticated OpenCode RPC and the server's home/store paths. Location changes reject stale selections rather than mutating a different store.

![ss-memory-status](docs/img/ss-memory-status.png)

![ss-memory-list-all](docs/img/ss-memory-list-all.png)

![ss-memory-detail](docs/img/ss-memory-detail.png)

### Project summaries and briefs

Native compaction hooks add instructions to the existing prompt and observe live completion. The Node bridge validates and saves checkpoints through core, keeping SQLite outside Bun. Manual and automatic summaries share brief rendering.

| Capability | OpenCode behavior |
| --- | --- |
| Manual summaries | Use shared CLI JSON add/update/remove commands in the project |
| Compaction autosummaries | Default-off `summary.autocapture.enabled`; valid matching live output saves with OpenCode source/receipt; missing, invalid or opaque output skips capture, and retention guidance controls model omission |
| Briefs | Independently enable `brief.enabled` for primary-request context delivery within existing budgets |

No extra inference or transcript reads. See the [overview and matrix](https://github.com/linellazatin/nanomneme/blob/main/README.md#project-summaries-and-startup-briefs), [native capture lifecycle](docs/OPENCODE_ADAPTER_MANUAL.md#automatic-compaction-checkpoints) and [manual JSON contract](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#project-work-summaries-and-briefs).

## Install

Registry examples use the published package. For unpublished changes, load the local checkout by directory. Use OpenCode 2.0.0 or later and Node.js 22.19+ (excluding Node 23, which lacks built-in FTS5) with built-in SQLite/FTS5 on the server's `PATH` (or `NMNM_NODE`). The Node engine permits 22.13+ with FTS5, but stock 22.13.0 lacks it.

Configure the server in `opencode.json(c)`:

```jsonc
{ "$schema": "https://opencode.ai/config.json", "plugins": ["@openlines/nmnm-opencode"] }
```

OpenCode automatically loads the package's `./tui` entry from the connected server's plugin list. For an explicit terminal-local registration, use global `${XDG_CONFIG_HOME:-~/.config}/opencode/cli.json` with `{"plugins":["@openlines/nmnm-opencode"]}`; do not put terminal preferences in server configuration. Press **ctrl+alt+m**. Local development must use the adapter directory, such as `{"plugins":["/absolute/path/to/nanomneme/adapters/opencode"]}`, not `index.js` or `tui.js`. A remote server must have the server plugin enabled; the terminal browser never substitutes local persistence.

New project databases receive a `.nanomneme/.gitignore` when absent; existing databases and ignore files are unchanged. See [store and Git safety](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#select-a-store).

### Upgrade from OpenCode V1

Upgrade the host first. Replace singular `plugin` entries and `tui.jsonc` registration with the `plugins` configuration above, and remove old file-based entries to avoid duplicate registration. Existing stores, settings and pins need no migration. If you must keep a V1 host, use a previously verified compatible adapter release from the [changelog](https://github.com/linellazatin/nanomneme/blob/main/CHANGELOG.md), match both registrations, and restart.

## Configuration

- Project settings (shared across adapters): `<repo>/.nanomneme/nmnm.jsonc`.
- Global settings: `${XDG_CONFIG_HOME:-~/.config}/opencode/nmnm.jsonc`.
- Pins (adapter-owned): `<repo>/.nanomneme/nmnm-opencode.json` and `~/.local/share/nanomneme/nmnm-opencode.json`.

See the [OpenCode Adapter Manual](docs/OPENCODE_ADAPTER_MANUAL.md) for the config schema, tool reference, and injection lifecycle.

## Develop

The browser exposes status, browse, detail, pin/unpin, and soft removal through the connected server. It has no local persistence fallback. Reads retry only typed `rpc.unavailable` failures while location plugins load, at most 50 attempts 100 ms apart. Mutations never retry; cancellation cannot roll back a dispatched synchronous mutation. For native, rendered terminal, and optional paid-provider checks, see the [compatibility guide](docs/OPENCODE_ADAPTER_MANUAL.md#host-compatibility).

Core hardening introduced in `0.3.0` is covered through the real Node bridge for Unicode search/validation, invalid metadata/range operators, and private project/global first-use storage; direct handlers cover monotonic patch/restore timestamps under frozen/backward clocks. Tool JSON is capped at 50 KiB before bridge serialization; oversized successful results return IDs/previews and CLI/export guidance, not a request to retry a create. Stored records stay complete. Export/import/verification remain core CLI operations, not adapter tools.

```sh
node --test adapters/opencode/test/*.test.js
```

## Shared opt-in diagnostics

Diagnostics default off. Enable shared `logging.enabled` in `~/.local/share/nanomneme/config.jsonc`. User-level adapter settings can override it. Raw error messages are not redacted. See the [Logger manual](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#configuration-and-record-contract) for configuration, record fields, permissions, and privacy boundaries.

OpenCode uses its existing user settings resolver under the OpenCode config directory. Node tool operations, CLI mutations, and confirmed TUI mutations are observed; index/navigation reads are unlogged. Each bridge process resolves settings anew. Spawn errors without a child PID emit one host-side failed record. Post-start transport/parse failures, including buffer overflow, report an unknown outcome and advise checking the store before retrying writes; they remain unlogged to avoid contradicting a bridge outcome. Server tools forward the host tool-context `sessionID`; TUI and CLI management use null correlation.

Pin mutations use a same-directory lock and atomic replacement. Competing writers receive a retry error; locks are never reclaimed automatically. After a crash, stop all adapter writers, remove the affected pin file’s `.lock` manually, then retry.

`src/logslines.js` binds this adapter to core’s shared logging runtime; it does not contain a separate observer or generated bundle. See the [Logger manual](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#source-and-artifact-map) for file roles and build rules.

## Project startup briefs

Set `brief.enabled` to true in the existing user/project `nmnm.jsonc` to include a deterministic project handoff through existing context delivery. Default is off; project false overrides user enablement. Use explicit summaries saved with `nmnm summary add --file summary.json` or eligible compaction autosummaries already saved in the project, then preview `nmnm brief`. No transcript ingestion, global brief store or separate model is involved. The brief uses space left by ordinary context. See [configuration, timing and limits](docs/OPENCODE_ADAPTER_MANUAL.md#project-startup-briefs).

To remove a brief source, use `nmnm summary remove <id> --json` with its project summary UUID. Briefs have no separate stored ID. The next primary request renders the remaining eligible summaries, or no brief if none remain. Already-injected context is unchanged.


Default-off [automatic compaction checkpoints](docs/OPENCODE_ADAPTER_MANUAL.md#automatic-compaction-checkpoints) use `summary.autocapture.enabled` independently of `brief.enabled`. The adapter appends instructions to the existing compaction call and validates live completed output through the Node bridge. Missing/invalid/opaque output skips capture; no transcript read or extra model request occurs. Status reports native callback requirements and connected-host availability.

Enabled project briefs can also include Pi native compaction checkpoints. The shared core labels that text historical/unverified and uses a complete recall pointer when full text exceeds the brief budget. Recall the project UUID for full detail; summary updates must preserve their original format.
