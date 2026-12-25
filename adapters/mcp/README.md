# nmnm-mcp

[![nmnm-mcp version](https://img.shields.io/badge/local_mcp-v0.1.2-white?logo=modelcontextprotocol)](https://github.com/linellazatin/nanomneme/tree/main/adapters/mcp)

Standalone Nanomneme memory server for local stdio MCP clients. Requires Node.js 22.19.0 or newer (excluding Node 23, which lacks built-in FTS5) with built-in SQLite and FTS5. Project and global storage are supported on macOS and Linux.

## Install

### Install from checkout

1. Run `npm ci` from the repository root. No build or pack step is needed.
2. Follow the [client registration examples](#register-in-your-client). Use an absolute path to Node and replace `/path/to/install/mcp/launch.js` with `/absolute/path/to/nanomneme/adapters/mcp/mcp/launch.js`.
3. Keep the client's working directory set to the intended workspace, not the checkout. To override workspace selection, pass `--project-dir` or `--project-env`.

### Install from an archive

1. Run `npm ci` from the repository root.
2. Run `npm run mcp:pack -- <output-directory>` to build the archive.
3. Create a stable installation directory and extract the printed archive with `tar -xzf <archive> -C <install-directory> --strip-components=1`.
4. Follow the [client registration examples](#register-in-your-client) using absolute paths to Node and the extracted `mcp/launch.js`.

The archive bundles checkout core, Logslines, and the locked production dependencies. The extracted server runs offline with Node.

## Tools

| Tool | Contract |
|---|---|
| `retain_memory` | Create with content or patch by ID and explicit fields. Creation records the configured source label. Patches preserve metadata and provenance and can restore a soft-removed record. |
| `recall_memory` | Read an active record by ID. Join large `record_json` pages with the same `updated_at`, then parse. Offsets count Unicode code points. |
| `retrieve_memory` | Search or list one store with bounded previews. Defaults to 5 items, accepts up to 20, and limits offsets to 1,000. Use `next_offset` or narrow selectors when `pagination_limited` is true. |
| `remove_memory` | Soft-remove by ID. Permanent deletion is available through the separate CLI or Workbench. |
| `memory_context` | Request read-only retention guidance, recent memory previews, and an optional project brief. Use it at the start of a task or to refresh context. |

Retention and removal advertise potentially destructive updates because patches can replace existing fields. Recall, retrieval, and context tools advertise read-only behavior. Client approval settings still control execution.

`store` defaults to `project`. Use the original store when patching or removing. The databases are `<project>/.nanomneme/memory.db` and `~/.local/share/nanomneme/memory.db`. Reads, removals, and patches against missing targets leave absent databases absent. Recall and remove return `not_found` for missing targets.

New project databases receive a `.nanomneme/.gitignore` when absent; existing databases and ignore files are unchanged. See [store and Git safety](https://github.com/linellazatin/nanomneme/blob/main/docs/CORE_CLI_MANUAL.md#select-a-store).

## Launch settings

Every client uses the same [launcher](mcp/launch.js) through its own MCP registration.

| Argument | Behavior |
|---|---|
| `--source <label>` | Required source for new memories. Use a lowercase slug such as `claude-code` or `opencode`, up to 128 characters. |
| `--config <path>` | Select an existing, readable, absolute user JSONC file. The default is `~/.local/share/nanomneme/nmnm-mcp.jsonc`. |
| `--project-dir <path>` | Bind to an existing absolute workspace. |
| `--project-env <variable>` | Read the absolute workspace from the named environment variable. An absent or invalid value fails startup. |
| `--session-env <variable>` | Optional and repeatable. Logslines uses the first nonblank value in argument order, or null. |

Choose at most one project argument. Otherwise the actual process working directory selects the project. Use one connection per workspace and reconnect after changing workspaces. Supply custom user config paths through a trusted registration. For prerelease registrations using `--harness`, use the corresponding example below.

## User and project settings

Put shared defaults in the default user file or the file selected by `--config`. Project overrides live at `<project>/.nanomneme/nmnm.jsonc`. Missing default and project files are allowed. Each memory settings file can be up to 256 KiB, with JSONC comments and trailing commas.

```jsonc
{
  "injection_budget": 2000,
  "autoretention": {
    "enabled": true,
    "never_persist": ["Secrets and transient logs"],
    "always_ask": ["Sensitive project details"],
    "always_persist": ["Durable implementation decisions"]
  },
  "brief": {"enabled": true},
  "logging": {"enabled": true}
}
```

`memory_context` rereads settings on each call. Project scalar values override user values. Autoretention lists merge and deduplicate, with never rules before ask rules and automatic retention guidance. The model interprets the rules. The budget defaults to 2,000 characters, is capped at 16,384, and disables context at zero. An enabled brief uses spare space after ordinary previews. An invalid JSONC file or invalid budget or retention rules returns a context error. Unusable brief settings or a failed brief read preserve ordinary context. Native integrations own automatic prompt reinjection and compaction capture.

### Logslines

Logging defaults off. The selected user file can override `logging.enabled` from `~/.local/share/nanomneme/config.jsonc`. Project settings have no logging authority. Invalid applicable logging configuration disables emission. The first eligible memory operation caches the setting until restart. Logs append to `~/.local/share/nanomneme/logs/nmnm-mcp.jsonl`. Context reads, discovery, requests rejected before dispatch, and host denials emit no row. [Logslines record contract](https://github.com/linellazatin/nanomneme/blob/main/docs/LOGGER.md#configuration-and-record-contract)

## Register in your client

Replace the example absolute paths. Use an existing settings file with `--config`, or omit those two arguments to select the default. Merge the sample into your client's configuration. Check the host's trust and tool approval settings when registering.

<details>
<summary><strong>Claude Code</strong></summary>

Use a project `.mcp.json`, or run the user-scoped CLI registration below. The launcher reads `CLAUDE_PROJECT_DIR` from the child process.

```json
{
  "mcpServers": {
    "nanomneme_mcp": {
      "type": "stdio",
      "command": "/path/to/node",
      "args": ["/path/to/install/mcp/launch.js", "--source", "claude-code", "--project-env", "CLAUDE_PROJECT_DIR", "--config", "/path/to/nmnm.jsonc"]
    }
  }
}
```

```sh
claude mcp add --scope user --transport stdio nanomneme_mcp -- /path/to/node /path/to/install/mcp/launch.js --source claude-code --project-env CLAUDE_PROJECT_DIR --config /path/to/nmnm.jsonc
claude mcp list
```

[Claude Code MCP configuration](https://code.claude.com/docs/en/mcp#option-3-add-a-local-stdio-server)
</details>

<details>
<summary><strong>Codex CLI</strong></summary>

Add to `~/.codex/config.toml` or `$CODEX_HOME/config.toml`. Leave `cwd` unset to bind to the session directory. The correlation fields are optional.

```toml
[mcp_servers.nanomneme_mcp]
command = "/path/to/node"
args = ["/path/to/install/mcp/launch.js", "--source", "codex", "--config", "/path/to/nmnm.jsonc", "--session-env", "CODEX_THREAD_ID", "--session-env", "CODEX_SESSION_ID"]
env_vars = ["CODEX_THREAD_ID", "CODEX_SESSION_ID"]
```

Check with `codex mcp list` or `/mcp` in the session. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
</details>

<details>
<summary><strong>Pi</strong></summary>

Use Pi's built-in MCP client. Add to `~/.pi/agent/mcp.json`, or use `.pi/mcp.json` in a trusted project. Relative `cwd` uses the session directory.

```json
{
  "mcpServers": {
    "nanomneme_mcp": {
      "command": "/path/to/node",
      "args": ["/path/to/install/mcp/launch.js", "--source", "pi", "--config", "/path/to/nmnm.jsonc"],
      "cwd": ".",
      "exposure": "direct"
    }
  }
}
```

Check with `pi mcp list` or `/mcp` in the session. [Pi MCP configuration](https://docs.pi.dev/latest/mcp)
</details>

<details>
<summary><strong>OpenCode</strong></summary>

Add to OpenCode V2's `opencode.jsonc` under `mcp.servers`. The working directory resolves inside each workspace and the tools are exposed directly.

```jsonc
{
  "mcp": {
    "servers": {
      "nanomneme_mcp": {
        "type": "local",
        "command": ["/path/to/node", "/path/to/install/mcp/launch.js", "--source", "opencode", "--config", "/path/to/nmnm.jsonc"],
        "cwd": ".",
        "codemode": false
      }
    }
  }
}
```

Check with `opencode mcp list`. OpenCode V1 places the server directly under `mcp` and uses different exposure settings. [OpenCode V2 configuration](https://opencode.ai/docs/mcp-servers/#local) · [OpenCode V1 configuration](https://opencode.ai/v1/docs/mcp-servers/#local)
</details>

<details>
<summary><strong>Hermes Agent</strong></summary>

Add under `mcp_servers` in `~/.hermes/config.yaml`. This example uses a fixed project. Use a distinct registration for each fixed workspace.

```yaml
mcp_servers:
  nanomneme_mcp:
    command: "/path/to/node"
    args: ["/path/to/install/mcp/launch.js", "--source", "hermes", "--config", "/path/to/nmnm.jsonc"]
    cwd: "/absolute/path/to/project"
```

Check with `hermes mcp test nanomneme_mcp`. [Hermes MCP configuration](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp#basic-configuration-reference)
</details>

<details>
<summary><strong>All other clients</strong></summary>

Use the same [installation steps](#install) for any client that can launch a local stdio MCP server. The process needs access to Node, the extracted archive, and the workspace. Clients that accept only an MCP URL require a stdio-to-HTTP bridge. [MCP transports](https://ts.sdk.modelcontextprotocol.io/v2/clients/connect)

Add a local server named `nanomneme_mcp` in your client's MCP configuration. For clients with separate command and argument fields, the server entry looks like this. If your client takes a command array, put the executable first, followed by the arguments.

```json
{
  "command": "/path/to/node",
  "args": [
    "/path/to/install/mcp/launch.js",
    "--source", "my-client",
    "--config", "/path/to/nmnm.jsonc",
    "--project-dir", "/absolute/path/to/project"
  ]
}
```

Use your client name as the source label. Omit `--config` and its value to use the default user file. Omit `--project-dir` and its value if the client starts the server in the intended workspace. Check the client's MCP server list for `memory_context`, `retain_memory`, `recall_memory`, `retrieve_memory`, and `remove_memory`.
</details>

If you registered the prerelease as `nanomneme_standalone`, rename the entry to `nanomneme_mcp` and update any tool permissions that reference the old name. Restart the client after editing its registration.

If a dedicated Nanomneme adapter is enabled alongside the standalone server, choose one set of memory tools for the session. Remove the standalone entry from the corresponding client config to disconnect it. The databases live independently of client registrations.

## Verify

`npm run validate` checks modern and legacy stdio and the extracted archive. Supply absolute CLI paths that can run with disposable homes. `NMNM_MCP_ARCHIVE` can point to an existing archive.

```sh
NMNM_CLAUDE_NATIVE=/path/to/claude NMNM_CODEX_NATIVE=/path/to/codex node --test adapters/mcp/test/native.test.js
NMNM_MCP_PI=/path/to/pi node --test adapters/mcp/test/pi.test.js
NMNM_MCP_OPENCODE_V2=/path/to/opencode node --test adapters/mcp/test/opencode.test.js
NMNM_MCP_HERMES=/path/to/hermes node --test adapters/mcp/test/hermes.test.js
```

Set all host variables and run `node --test adapters/mcp/test/*.test.js` for the combined suite. For Claude Code and Codex terminal approval checks, set `NMNM_MCP_TERMINAL_PYTHON` to Python with `pexpect` and `pyte` installed. Shared CI and release validation require the native journeys through Claude Code, Codex CLI, Pi and OpenCode, including terminal approvals, plus separate Hermes discovery. See `.github/workflows/validate.yml` for the pinned host setup.

On macOS, scripted native calls verified the configured context on Claude Code, Codex CLI, Pi, and OpenCode V2. Claude Code and Codex also passed terminal approval checks. Hermes Agent source checkout `bcda26ea` discovered all five tools through its native stdio connection check. OpenCode V1, native Linux, and a Hermes model-driven session remain unverified for this release.
