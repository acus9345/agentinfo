import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Secrets planted all over the fixture; none may appear in any output. */
export const SECRETS = [
  "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345",
  "ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789",
  "xoxb-1234567890-abcdefghijkl",
  "AKIAIOSFODNN7EXAMPLE",
  "hunter2-db-password",
  "supersecretheadervalue",
  "querytoken123",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  "AIzaSyD-1234567890abcdefghijklmnopqrstu",
  "plainvalueofenv",
  "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MEFCQ0RFRkdISUpLTE1OT1A",
  "npm_abcdefghijklmnopqrstuvwxyz0123456789",
];

export function write(root: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
}

export function fixture(): { home: string; cwd: string; bin: string } {
  const base = mkdtempSync(join(tmpdir(), "agentinfo-"));
  const home = join(base, "home", "alice");
  const cwd = join(home, "code", "webapp");
  const bin = join(base, "bin");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const [ant, ghp, xox, akia, pw, , qtok, jwt, gkey, envv, b64, npmTok] = SECRETS;
  write(home, {
    ".claude/settings.json": JSON.stringify({
      model: "opus",
      env: { ANTHROPIC_API_KEY: ant, SOME_FLAG: envv },
      permissions: { defaultMode: "acceptEdits", allow: ["Bash(npm test)"], deny: ["Read(./.env)"] },
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `GITHUB_TOKEN=${ghp} node ${home}/.claude/hooks/guard.mjs --api-key ${pw}` }] }],
        PostToolUse: [{ matcher: "Edit|Write", hooks: [{ type: "command", command: "npx prettier --write", async: true }] }],
        Stop: [{ hooks: [{ type: "http", url: `https://hooks.example.com/notify?token=${qtok}` }] }],
      },
      enabledPlugins: { "commit-commands@claude-plugins-official": true, "old-thing@acme": false },
    }),
    ".claude/plugins/installed_plugins.json": JSON.stringify({ version: 2, plugins: { "commit-commands@claude-plugins-official": [{ scope: "user", version: "1.2.0", installPath: `${home}/.claude/plugins/cache/x` }] } }),
    ".claude/CLAUDE.md": "# me\nprefer pnpm\n",
    ".claude.json": JSON.stringify({
      oauthAccount: { emailAddress: "alice@example.com", accessToken: jwt },
      mcpServers: {
        github: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: ghp } },
        linear: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${b64}` } },
      },
      projects: { [cwd]: { mcpServers: { db: { command: "uvx", args: ["mcp-postgres", `postgres://admin:${pw}@db.internal:5432/app`] } } }, "/other": { mcpServers: { nope: { command: "x" } } } },
    }),
    ".codex/config.toml": [
      'model = "gpt-5-codex"',
      'approval_policy = "on-request"',
      "",
      "[mcp_servers.slack]",
      'command = "npx"',
      'args = ["-y", "slack-mcp", # comment',
      '  "--token", "' + xox + '"]',
      `env = { SLACK_BOT_TOKEN = "${xox}" }`,
      "",
      '[mcp_servers."aws docs"]',
      'url = "https://aws.example.com/mcp?key=' + akia + '"',
      "[mcp_servers.aws-docs.env]",
      `AWS_SECRET = "${akia}"`,
    ].join("\n"),
    ".gemini/settings.json": `{
      // comments are allowed here
      "model": { "name": "gemini-2.5-pro" },
      "mcpServers": { "maps": { "httpUrl": "https://maps.example.com/mcp", "headers": { "X-Goog-Api-Key": "${gkey}" } }, },
    }`,
    ".cursor/mcp.json": JSON.stringify({ mcpServers: { figma: { url: "https://figma.example.com/sse" }, off: { command: "x", disabled: true } } }),
    ".npmrc": `//registry.npmjs.org/:_authToken=${npmTok}`,
  });
  write(cwd, {
    ".claude/settings.json": JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: `"$CLAUDE_PROJECT_DIR"/.claude/hooks/ctx.sh` }] }] } }),
    ".claude/settings.local.json": "{ not json",
    ".mcp.json": JSON.stringify({ mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp@latest"] } } }),
    ".vscode/mcp.json": JSON.stringify({ servers: { context7: { type: "http", url: "https://mcp.context7.com/mcp" } } }),
    "AGENTS.md": "a\nb\nc\n",
    "CLAUDE.md": `see ${ant}\n`,
    ".cursor/rules/style.mdc": "x\n",
    ".cursor/rules/image.png": "binary",
  });
  // fake agent binaries runnable on this host: a .cmd shim on Windows, an executable sh script elsewhere
  const fake = (name: string, out: string) => {
    if (process.platform === "win32") {
      writeFileSync(join(bin, `${name}.cmd`), `@echo ${out}\r\n`);
      return;
    }
    const p = join(bin, name);
    writeFileSync(p, `#!/bin/sh\necho "${out}"\n`);
    chmodSync(p, 0o755);
  };
  fake("claude", "2.1.104 (Claude Code)");
  fake("codex", "codex-cli 0.46.0");
  fake("gemini", "0.9.0-nightly.20251020");
  writeFileSync(join(bin, "aider"), "not executable");
  return { home, cwd, bin };
}
