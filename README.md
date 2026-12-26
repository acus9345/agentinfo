# agentinfo

**`envinfo` for AI coding agents.** Unlike [envinfo](https://github.com/tabrindle/envinfo), which covers OS, Node, browsers and npm packages and in recent versions prints only the **versions** of Claude Code, Codex, Cursor Agent and opencode, or health checks like ai-setup-doctor, agentinfo lists your MCP servers, hooks and plugins with secrets redacted automatically, ready to paste into an issue.

One command prints a Markdown report of your agent setup: installed agents and their versions, MCP servers, hooks, plugins, settings and instruction files. Secrets, tokens,
env values, home paths and your user name are redacted, so you can paste it straight into a GitHub issue.

```sh
npx @acus9345/agentinfo            # Markdown to stdout
npx @acus9345/agentinfo --details | pbcopy   # collapsible block for an issue
```

## Why

Every bug report about Claude Code, Codex, an MCP server or a hook plugin starts with the same questions:
*which agent version? which MCP servers? which hooks run on PreToolUse? any plugins?* Answering them means
opening `~/.claude.json`, `~/.claude/settings.json`, `.mcp.json`, `~/.codex/config.toml` and others, then
copy-pasting them. Those files are full of API keys, bearer headers, database URLs and home paths. People
either leak secrets or give up and file "doesn't work".

`envinfo` solved this for Node/browser versions years ago. `agentinfo` does the same for agents. It is aimed
at **maintainers** too: add `npx @acus9345/agentinfo --details` to your issue template.

## What it reports

| Section | Sources |
|---|---|
| Agents + versions | `claude`, `codex`, `gemini`, `cursor-agent`, `copilot`, `opencode`, `aider`, `goose`, `amp`, `qwen`, `crush`, `windsurf` on `PATH` (runs `--version`, 8 s timeout) and their config dirs |
| Settings | model, permission mode, allow/deny **counts**, env **count** (Claude Code user/project/local/managed, Codex, Gemini, OpenCode) |
| MCP servers | Claude Code (`~/.claude.json` user + per-project local scope, `.mcp.json`), Codex `config.toml`, Gemini, Qwen, Cursor, VS Code `.vscode/mcp.json`, Windsurf, Copilot CLI, OpenCode. Name, scope, transport, command/URL, and env/header **counts only** |
| Hooks | Claude Code (all settings scopes), Gemini, Qwen, Cursor `hooks.json`: event, matcher, handler, async |
| Plugins | Claude Code `enabledPlugins` + `installed_plugins.json` (v1 and v2) with versions |
| Instruction files | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursor/rules/*`, Copilot instructions… **line counts only**, contents never printed |
| Warnings | unreadable or invalid config files, with the file name and (for TOML) the line; also printed on stderr (useful by itself: a broken `settings.local.json` is a common cause of "my hook doesn't run") |

`CLAUDE_CONFIG_DIR` and `CODEX_HOME` are honored and shown as `$CLAUDE_CONFIG_DIR/...`.

## Example

Real output from the test fixture. The fixture plants 12 secrets (Anthropic/GitHub/Slack/AWS/Google/npm keys,
a JWT, a DB password, bearer headers, query tokens). None of them survive:

<!-- agentinfo 0.1.0: redacted report (no secrets, tokens, env values or home paths). Review before posting. -->
<details><summary>Agent environment</summary>

### Agent environment

**System:** linux 6.12.94+ (x64) · Node v20.19.2 · zsh · ghostty · git 2.47.3

**Agents**

| Agent | Version | Binary | Config dir |
|---|---|---|---|
| Claude Code | 2.1.104 | `~/.local/bin/claude` | `~/.claude` |
| OpenAI Codex CLI | 0.46.0 | `~/.local/bin/codex` | `~/.codex` |
| Gemini CLI | 0.9.0-nightly.20251020 | `~/.local/bin/gemini` | `~/.gemini` |
| Cursor (agent CLI) | — | not on PATH | `~/.cursor` |

**Settings files**

| Client | Scope | File | Model | Notes |
|---|---|---|---|---|
| Claude Code | user | `~/.claude/settings.json` | opus | defaultMode acceptEdits, 1 allow, 1 deny, env: 2 var(s) |
| Claude Code | project | `./.claude/settings.json` |  |  |
| Codex | user | `~/.codex/config.toml` | gpt-5-codex | approval_policy on-request |
| Gemini CLI | user | `~/.gemini/settings.json` | gemini-2.5-pro |  |

**MCP servers (11)**

| Client | Scope | Name | Transport | Command / URL | Env / headers |
|---|---|---|---|---|---|
| Claude Code | user | github | stdio | `npx -y @modelcontextprotocol/server-github` | 1 env |
| Claude Code | user | linear | http | `https://mcp.linear.app/mcp` | 1 header |
| Claude Code | local | db | stdio | `uvx mcp-postgres postgres://db.internal:5432/app` | — |
| Claude Code | project | playwright | stdio | `npx @playwright/mcp@latest` | — |
| Codex | user | slack | stdio | `npx -y slack-mcp --token <redacted>` | 1 env |
| Codex | user | aws docs | http | `https://aws.example.com/mcp?<redacted>` | — |
| Codex | user | aws-docs | unknown |  | 1 env |
| Gemini CLI | user | maps | http | `https://maps.example.com/mcp` | 1 header |
| Cursor | user | figma | sse | `https://figma.example.com/sse` | — |
| Cursor | user | off (disabled) | stdio | `x` | — |
| VS Code | project | context7 | http | `https://mcp.context7.com/mcp` | — |

**Hooks (4)**

| Client | Scope | Event | Matcher | Handler |
|---|---|---|---|---|
| Claude Code | user | PreToolUse | `Bash` | `GITHUB_TOKEN=<redacted> node ~/.claude/hooks/guard.mjs --api-key <redacted>` |
| Claude Code | user | PostToolUse | `Edit\|Write` | `npx prettier --write` (async) |
| Claude Code | user | Stop | * | http: `https://hooks.example.com/notify?<redacted>` |
| Claude Code | project | UserPromptSubmit | * | `"$CLAUDE_PROJECT_DIR"/.claude/hooks/ctx.sh` |

**Plugins (2)**

| Client | Plugin | Marketplace | Version | Enabled |
|---|---|---|---|---|
| Claude Code | commit-commands | claude-plugins-official | 1.2.0 | yes |
| Claude Code | old-thing | acme |  | no |

**Instruction files**

| File | Scope | Lines |
|---|---|---|
| `CLAUDE.md` | project | 1 |
| `AGENTS.md` | project | 3 |
| `.cursor/rules/style.mdc` | project | 1 |
| `~/.claude/CLAUDE.md` | user | 2 |

**Warnings**

- ./.claude/settings.local.json: invalid JSON (Expected property name or '}' in JSON at position 2)

</details>

## Redaction

Everything printed (Markdown **and** `--json`) goes through one redactor, and only the fields listed above are
read. It removes:

- known token shapes: `sk-…`, `ghp_`/`github_pat_`, `glpat-`, `xox?-`, `AKIA…`, `AIza…`, `ya29.`, `npm_`, Stripe, `hf_`, Notion, Linear, Groq, Figma and others, JWTs, PEM keys
- env values (`FOO=bar cmd`, MCP `env`/`environment` blocks are only counted)
- URL credentials (`postgres://user:pw@host`) and **all** query strings, long opaque URL path segments (webhook secrets)
- auth headers (`Authorization`, `x-api-key`, `X-…-Token`, `Cookie`), `Bearer …`, `"apiKey": "…"` in JSON arguments, `curl -u`, and values of `--token`/`--api-key`/`--password`-style flags
- long hex strings and mixed-case base64 blobs
- your project path (`.`), home directory (`~`), `/home/<user>`, `/Users/<user>`, `C:\Users\<user>`, and your user name anywhere

A test plants secrets across a fake home directory and asserts that none appear in either output format.
Still, it is a heuristic: **read the report before posting it.**

## Usage

```
agentinfo [options]
      --details          wrap the report in a collapsible <details> block
      --json             redacted JSON instead of Markdown
      --only <ids>       comma list: claude,codex,gemini,cursor,vscode,copilot,opencode,aider,goose,amp,qwen,crush,windsurf
      --no-versions      don't run "<agent> --version" (config files only, faster)
  -C, --cwd <dir>        project directory to inspect (default: cwd)
```

Exit codes: `0` ok, `2` usage error. It is read-only: it never writes files, starts MCP servers or makes
network calls.

### Library

```ts
import { collect, toMarkdown, toJson } from "agentinfo";
const report = await collect({ cwd: process.cwd(), versions: false });
console.log(toMarkdown(report, { home: os.homedir(), cwd: process.cwd() }));
```

`collect()` returns **raw** values; always render through `toMarkdown`/`toJson` (or `redact()`) before
showing them to anyone.

## Compared to

| | Scope | Output | Redaction |
|---|---|---|---|
| **agentinfo** | 12 agents/clients: versions, MCP, hooks, plugins, settings, instruction files | paste-ready Markdown / JSON | secrets, env values, query strings, home paths, user name |
| [`envinfo`](https://github.com/tabrindle/envinfo) | OS, Node, browsers, npm packages; recent versions also print Claude Code, Codex, Cursor Agent and opencode **versions** | Markdown/JSON | none needed: no MCP servers, hooks, plugins or settings |
| `claude doctor` / `/doctor` | Claude Code install health | terminal UI | not meant for sharing; Claude only |
| `claude mcp list`, `codex mcp list` | one client's MCP servers | terminal text | prints commands and args as-is |
| [ccli](https://github.com/jackchuka/ccli) | deep Claude Code inventory (skills, memory, usage) | terminal / JSON | masks MCP secrets; Claude only |
| [ai-setup-doctor](https://www.npmjs.com/package/ai-setup-doctor), [setup-doctor](https://www.npmjs.com/package/setup-doctor) | **health check / score** of rules, MCP configs, secrets hygiene | findings, score, CI gate | flags hardcoded secrets rather than listing your setup |
| [skopecreep](https://github.com/Gprad-Work/skopecreep), [`@vulnify/cli audit`](https://docs.vulnify.io/mcp/audit/) | **security audit** of agent configs (risky permissions, secrets at rest) | findings / score | masks secrets |
| Copy-pasting config files | everything | whatever you paste | whatever you remember to delete |

The security auditors answer "is this setup dangerous?". `agentinfo` answers "what exactly is this person
running?" for a maintainer reading a bug report. It produces a compact, consistent, redacted block that
looks the same for everyone.

## Limitations

- Config locations follow each tool's documentation as of late 2026 and the formats change often. Claude
  Desktop, JetBrains, Zed and Cline are not covered yet. PRs welcome.
- Versions come from `<bin> --version`. A wrapper that prints nothing shows `?`.
- The built-in TOML reader covers what Codex configs use (tables, dotted/quoted keys, inline tables, arrays,
  multiline strings). It is not a full TOML 1.0 parser, but it rejects malformed files (bad headers, unquoted strings,
  unterminated strings/arrays) with a warning naming the file and line instead of guessing.
- Redaction is pattern-based. An unusual secret in a non-secret-looking position (e.g. a positional CLI
  argument with no recognizable shape) can slip through. Review before posting.
- Tested on Linux. Windows (`PATHEXT`, `C:\Users`) and macOS paths are unit-tested but not run on real machines.

## License

MIT © acus9345
