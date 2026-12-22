# nmnm-claude

[![nmnm-claude version](https://img.shields.io/badge/claude-v0.3.3-orange?logo=claudecode)](https://github.com/linellazatin/nanomneme/tree/main/adapters/claude)

Claude Code adapter for [nanomneme](https://github.com/linellazatin/nanomneme/blob/main/README.md): a plugin that gives Claude native, observable memory tools backed by the shared nanomneme SQLite store, plus bounded memory injection at session start. Memory is reusable across Claude, Pi, and other adapters; only the harness-facing surface differs.

## Features

- A local stdio **MCP server** (`mcp/server.js`) exposing `retain_memory`, `recall_memory`, `retrieve_memory`, and `remove_memory`, using generated core and logging runtimes built from the checkout. New retains record `metadata.source` as `"claude-code"`; ID-based patches preserve existing source when metadata is omitted. `list` and `search` accept `--source all|claude-code`.
- A **`SessionStart` hook** that injects optional autoretention guidance before the bounded project/global index as transient context. Disabled **`UserPromptSubmit`** reinjection reads settings only; enabled reinjection persists an ephemeral prompt counter and builds context only on its configured cadence.
- A **`memory-guide` Skill** (`/nanomneme:memory-guide`) teaching when to use memory and how to choose project vs global.
- A deterministic **`memory` command**: `bin/memory.js` (`status`, `list`, `search`, `show`, `pin`, `unpin`, `remove`) plus a `/nanomneme:memory` slash command that embeds it and relays output through the model. Invoke the script directly with `!` for output without a model turn.

### Project summaries and briefs

PreCompact adds checkpoint/retention instructions to Claude’s existing compaction call; PostCompact validates matching output and saves it through generated core. Manual and automatic summaries share project storage and historical briefs.

| Capability | Claude behavior |
| --- | --- |
| Manual summaries | Use shared CLI JSON add/update/remove commands in the project |
| Compaction autosummaries | Default-off `summary.autocapture.enabled`; valid matching output saves with Claude source and receipt; the compaction model must omit checkpoints not permitted by retention guidance |
| Briefs | Independently enable `brief.enabled` for existing context-hook delivery within context budgets |

No extra inference, transcript reads or repair turns. See the [overview and matrix](https://github.com/linellazatin/nanomneme/blob/main/README.md#project-summaries-and-startup-briefs), [capture lifecycle](docs/CLAUDE_ADAPTER_MANUAL.md#automatic-compaction-checkpoints) and [manual JSON contract](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#project-work-summaries-and-briefs).

## Install

Requires Claude Code 2.1.196 or later and Node.js 22.13+ (excluding Node 23, which lacks built-in FTS5) with FTS5 in built-in `node:sqlite`. Upgrade Claude Code before updating the plugin. Older hosts may reject the entire hook file even when capture is disabled. Install through the nanomneme marketplace (`.claude-plugin/marketplace.json` at the repo root):

```
/plugin marketplace add linellazatin/nanomneme
/plugin install nanomneme@openlines
```

Claude ships generated core and self-contained logging runtimes, including license notices. Copied marketplace plugins install only external dependencies from the registry-only lockfile; core publication is not a prerequisite. Dependency floors live in the adapter manifest, and the lockfile records exact resolutions. Regenerate runtime changes with `npm run logslines:build -- --fast`; CI rejects stale artifacts, and standalone validation exercises the copied plugin without an installed core package. See [Claude's dependency installation rules](https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies).

For a marketplace added from a local path, or direct development loading, Claude loads the plugin in place and does not install dependencies. Run `npm ci` at the monorepo root for external dependencies; the adapter still uses its checked-in generated core/logging runtimes. After changing their source inputs, regenerate and validate them as described in the manual. A root workspace install does not supply dependencies to a copied marketplace cache.

The MCP server auto-enables; its tools appear as `mcp__plugin_nanomneme_memory__<tool>`. See the [Claude Adapter Manual](docs/CLAUDE_ADAPTER_MANUAL.md) for the full step-by-step guide, including local development loading.

New project databases receive a `.nanomneme/.gitignore` when absent; existing databases and ignore files are unchanged. See [store and Git safety](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#select-a-store).

## Configuration

- Project settings (shared across adapters): `<repo>/.nanomneme/nmnm.jsonc`.
- Global settings: `${CLAUDE_PLUGIN_DATA}/nmnm.jsonc`. Under a real install that is the per-plugin data dir (`~/.claude/plugins/data/<plugin>-<marketplace>/nmnm.jsonc`, currently `nanomneme-openlines`); `~/.claude/nmnm.jsonc` applies only when `CLAUDE_PLUGIN_DATA` is unset. This location is per-plugin (not shared, moves on rename) — prefer project settings for anything shared with other adapters.
- Pins (adapter-owned): `<repo>/.nanomneme/nmnm-claude.json` and `~/.local/share/nanomneme/nmnm-claude.json`.

See the [Claude Adapter Manual](docs/CLAUDE_ADAPTER_MANUAL.md) for the full config schema, tool reference, and behavior.

## Develop

Core hardening introduced in `0.3.0` is covered at the tool handlers for Unicode search/validation, invalid metadata/range operators, private project/global first-use storage, and monotonic patch/restore timestamps under frozen/backward clocks; management CLI tests cover Unicode/structured search and malformed-query errors. Tool-handler APIs are unchanged. Export/import/verification remain core CLI operations, not adapter tools.

```sh
node --test adapters/claude/test/*.test.js
```

`npm run validate` also installs a disposable copied plugin from its external-only lockfile with lifecycle scripts disabled, audits that dependency tree, runs this suite and the full core contract against the generated bundle, and exercises the stdio MCP 4Rs and management CLI without installing registry core. A separate CI job requires native brief and compaction checks at the host floor and against a copied plugin with a newer host. It uses synthetic providers and does not certify marketplace registration or real-model behavior. See the manual's [runtime and dependency refresh procedure](docs/CLAUDE_ADAPTER_MANUAL.md#refresh-bundled-runtimes-and-external-dependencies).

Opt-in [automatic compaction checkpoints](docs/CLAUDE_ADAPTER_MANUAL.md#automatic-compaction-checkpoints) use `summary.autocapture.enabled` independently of `brief.enabled`. PreCompact requests structured output in the existing model call; PostCompact validates and saves it with Claude provenance. Invalid/missing output skips capture without another inference request. Retention policy compliance remains model-dependent. Native production-hook tests cover manual/automatic compaction, failure and fresh-session brief delivery.

## Shared opt-in diagnostics

Diagnostics default off. Enable shared `logging.enabled` in `~/.local/share/nanomneme/config.jsonc`. User-level adapter settings can override it. Raw error messages are not redacted. See the [Logger manual](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#configuration-and-record-contract) for configuration, record fields, permissions, and privacy boundaries.

Claude uses its existing user settings resolver (`CLAUDE_PLUGIN_DATA` when supplied, otherwise `~/.claude/nmnm.jsonc`). Explicit MCP 4Rs and management mutations are observed; context hooks and read-only management are unlogged. Restart the MCP process to refresh cached settings. Correlation is null.

Pin mutations use a same-directory lock and atomic replacement. Competing writers receive a retry error; locks are never reclaimed automatically. After a crash, stop all adapter writers, remove the affected pin file’s `.lock` manually, then retry.

`src/logslines.js` binds this adapter to its local `src/logging-runtime.generated.js`, built from the same shared observer source as core's logging export. Persistence uses the separate local `src/core-runtime.generated.js`; neither runtime requires an installed core package. See the [Logger manual](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#source-and-artifact-map) for file roles and build rules.

## Project startup briefs

Set `brief.enabled` to true in the existing user/project `nmnm.jsonc` to include a deterministic project handoff through existing context delivery. Default is off; project false overrides user enablement. Use explicit summaries saved with `nmnm summary add --file summary.json` or eligible compaction autosummaries already saved in the project, then preview `nmnm brief`. No transcript ingestion, global brief store or separate model is involved. The brief uses space left by ordinary context. See [configuration, timing and limits](docs/CLAUDE_ADAPTER_MANUAL.md#project-startup-briefs).

To remove a brief source, use `nmnm summary remove <id> --json` with its project summary UUID. Briefs have no separate stored ID; the next configured refresh/reinjection or new session renders the remaining eligible summaries, or no brief when none remain. Already-injected context is unchanged.

Enabled project briefs can also include Pi native compaction checkpoints. The shared core labels that text historical/unverified and uses a complete recall pointer when full text exceeds the brief budget. Recall the project UUID for full detail; summary updates must preserve their original format.
