import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, release, userInfo } from "node:os";
import { basename, join } from "node:path";
import { parseJsonc, parseToml, type TomlTable } from "./parse.js";

export interface AgentDef {
  id: string;
  name: string;
  bins: string[];
  /** Config dirs relative to home (first existing wins). */
  dirs: string[];
  /** Client labels used in the MCP/hooks/settings tables (for --only). */
  clients?: string[];
}

export const AGENTS: AgentDef[] = [
  { id: "claude", name: "Claude Code", bins: ["claude"], dirs: [".claude"], clients: ["Claude Code"] },
  { id: "codex", name: "OpenAI Codex CLI", bins: ["codex"], dirs: [".codex"], clients: ["Codex"] },
  { id: "gemini", name: "Gemini CLI", bins: ["gemini"], dirs: [".gemini"], clients: ["Gemini CLI"] },
  { id: "cursor", name: "Cursor (agent CLI)", bins: ["cursor-agent"], dirs: [".cursor"], clients: ["Cursor"] },
  { id: "vscode", name: "VS Code", bins: [], dirs: [], clients: ["VS Code"] },
  { id: "copilot", name: "GitHub Copilot CLI", bins: ["copilot"], dirs: [".copilot"], clients: ["Copilot CLI"] },
  { id: "opencode", name: "OpenCode", bins: ["opencode"], dirs: [".config/opencode"], clients: ["OpenCode"] },
  { id: "aider", name: "Aider", bins: ["aider"], dirs: [] },
  { id: "goose", name: "Goose", bins: ["goose"], dirs: [".config/goose"] },
  { id: "amp", name: "Amp", bins: ["amp"], dirs: [".config/amp"] },
  { id: "qwen", name: "Qwen Code", bins: ["qwen"], dirs: [".qwen"], clients: ["Qwen Code"] },
  { id: "crush", name: "Crush", bins: ["crush"], dirs: [".config/crush"] },
  { id: "windsurf", name: "Windsurf", bins: ["windsurf"], dirs: [".codeium/windsurf"], clients: ["Windsurf"] },
];

export interface Agent {
  id: string;
  name: string;
  /** Path to the binary (raw; redact before printing). */
  bin?: string;
  version?: string;
  configDir?: string;
}

export interface McpServer {
  client: string;
  scope: string;
  name: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  /** Command line or URL (raw; redact before printing). */
  target: string;
  envCount: number;
  headerCount: number;
  disabled: boolean;
  source: string;
}

export interface Hook {
  client: string;
  scope: string;
  event: string;
  matcher: string;
  type: string;
  command: string;
  async: boolean;
  source: string;
}

export interface Plugin {
  client: string;
  name: string;
  marketplace?: string;
  version?: string;
  enabled?: boolean;
  scope: string;
}

export interface InstructionFile {
  file: string;
  lines: number;
  scope: "project" | "user";
}

export interface SettingsFile {
  client: string;
  scope: string;
  file: string;
  model?: string;
  extra?: string;
}

export interface System {
  os: string;
  release: string;
  arch: string;
  node: string;
  shell?: string;
  terminal?: string;
  git?: string;
  /** Agent this report was generated from, if detectable (CLAUDECODE=1 etc.). */
  insideAgent?: string;
}

export interface Report {
  generator: string;
  system: System;
  agents: Agent[];
  settings: SettingsFile[];
  mcp: McpServer[];
  hooks: Hook[];
  plugins: Plugin[];
  instructions: InstructionFile[];
  warnings: string[];
  /** Env-configured config dirs, so the renderer can show them as $VAR instead of a raw path. */
  aliases: Record<string, string>;
}

export type Probe = (bin: string, args: string[]) => Promise<string | undefined>;

export interface CollectOptions {
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Run `<bin> --version`. Default true. */
  versions?: boolean;
  probe?: Probe;
  /** Only these agent ids. */
  only?: string[];
  generator?: string;
}

export const defaultProbe: Probe = (bin, args) =>
  new Promise((resolve) => {
    // .cmd/.bat shims need cmd.exe; building the line ourselves avoids Node's shell + args deprecation warning (DEP0190)
    const shim = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const [file, argv] = shim ? [process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `""${bin}" ${args.join(" ")}"`]] : [bin, args];
    execFile(file, argv, { timeout: 8000, windowsHide: true, windowsVerbatimArguments: shim, env: { ...process.env, NO_COLOR: "1", CI: "1" } }, (err, stdout, stderr) => {
      const out = `${stdout}\n${stderr}`.trim();
      resolve(err && !out ? undefined : out);
    });
  });

export function extractVersion(out: string | undefined): string | undefined {
  if (!out) return undefined;
  const m = /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(out);
  return m?.[1];
}

/** Find an executable on PATH (PATHEXT-aware on Windows). */
export function which(bin: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | undefined {
  const sep = platform === "win32" ? ";" : ":";
  const exts = platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean).map((e) => e.toLowerCase())] : [""];
  for (const dir of (env.PATH ?? env.Path ?? "").split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, bin + ext);
      try {
        const st = statSync(p);
        if (st.isFile() && (platform === "win32" ? ext !== "" : (st.mode & 0o111) !== 0)) return p;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
/** Forward slashes, so reports read the same on every OS (redaction matches both forms). */
const slash = (p: string) => p.replace(/\\/g, "/");

/** V8 quotes the text around the error, which may be a secret: `Unexpected token 'x', ..."KEY": xyz"... is not valid JSON`. */
function jsonErrorMessage(e: Error): string {
  return e.message.replace(/, (?:\.\.\.)?"[\s\S]*$/, "").split("\n")[0]!;
}

class Ctx {
  warnings: string[] = [];
  private readonly seen = new Set<string>();
  constructor(readonly home: string, readonly cwd: string) {}
  /** False the second time: in the home directory, user and project config are the same files. */
  private first(file: string): boolean {
    if (this.seen.has(file)) return false;
    this.seen.add(file);
    return existsSync(file);
  }
  read(file: string): unknown {
    if (!this.first(file)) return undefined;
    try {
      return parseJsonc(readFileSync(file, "utf8"));
    } catch (e) {
      this.warnings.push(`${slash(file)}: invalid JSON (${jsonErrorMessage(e as Error)})`);
      return undefined;
    }
  }
  toml(file: string): TomlTable | undefined {
    if (!this.first(file)) return undefined;
    try {
      return parseToml(readFileSync(file, "utf8"));
    } catch (e) {
      this.warnings.push(`${slash(file)}: invalid TOML (${(e as Error).message}); its MCP servers and settings are not listed`);
      return undefined;
    }
  }
}

function count(v: unknown): number {
  return isObj(v) ? Object.keys(v).length : Array.isArray(v) ? v.length : 0;
}

/** Quotes an argument with spaces, so it reads (and is redacted) as one value. */
function quoteArg(arg: string): string {
  if (!/\s/.test(arg)) return arg;
  return arg.includes('"') && !arg.includes("'") ? `'${arg}'` : `"${arg.replace(/"/g, '\\"')}"`;
}

/** Normalise the many MCP server shapes (Claude/Cursor/Gemini/VS Code/Windsurf/OpenCode/Codex). */
export function mcpFrom(name: string, raw: unknown, client: string, scope: string, source: string): McpServer {
  const r = isObj(raw) ? raw : {};
  const url = asStr(r.url) ?? asStr(r.httpUrl) ?? asStr(r.serverUrl);
  let command: string[] = [];
  if (Array.isArray(r.command)) command = r.command.map(String); // opencode: command: ["npx", "x"]
  else if (asStr(r.command)) command = [asStr(r.command)!, ...(Array.isArray(r.args) ? r.args.map(String) : [])];
  const t = asStr(r.type) ?? asStr(r.transport);
  let transport: McpServer["transport"] = "unknown";
  if (t === "sse" || (!t && url && !command.length && /\/sse\/?(\?|$)/.test(url))) transport = "sse";
  else if (url && !command.length) transport = "http";
  else if (command.length) transport = "stdio";
  const target = transport === "stdio" ? command.map(quoteArg).join(" ") : url ?? "";
  return {
    client, scope, name, transport, target,
    envCount: count(r.env) + count(r.environment) + count(r.env_vars),
    headerCount: count(r.headers) + count(r.http_headers),
    disabled: r.disabled === true || r.enabled === false,
    source,
  };
}

function mcpMap(map: unknown, client: string, scope: string, source: string, out: McpServer[]): void {
  if (!isObj(map)) return;
  for (const [name, raw] of Object.entries(map)) out.push(mcpFrom(name, raw, client, scope, source));
}

/** Claude Code-style hooks: { Event: [{ matcher, hooks: [{ type, command }] }] }. Also Cursor's { event: [{ command }] }. */
export function hooksFrom(hooks: unknown, client: string, scope: string, source: string): Hook[] {
  const out: Hook[] = [];
  if (!isObj(hooks)) return out;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      if (!isObj(g)) continue;
      const handlers = Array.isArray(g.hooks) ? g.hooks : [g];
      for (const h of handlers) {
        if (!isObj(h)) continue;
        const command = asStr(h.command) ?? asStr(h.url) ?? asStr(h.prompt)?.slice(0, 60) ?? (asStr(h.server) ? `${asStr(h.server)}:${asStr(h.tool) ?? ""}` : "");
        out.push({ client, scope, event, matcher: asStr(g.matcher) ?? "", type: asStr(h.type) ?? "command", command, async: h.async === true, source });
      }
    }
  }
  return out;
}

function lineCount(file: string): number {
  try {
    const t = readFileSync(file, "utf8");
    return t ? t.split(/\r?\n/).length - (t.endsWith("\n") ? 1 : 0) : 0;
  } catch {
    return 0;
  }
}

const PROJECT_INSTRUCTIONS = ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md", "AGENTS.md", "AGENTS.override.md", "GEMINI.md", "QWEN.md", ".cursorrules", ".windsurfrules", ".clinerules", ".github/copilot-instructions.md", "CONVENTIONS.md"];
const RULE_DIRS = [".cursor/rules", ".claude/rules", ".windsurf/rules", ".github/instructions", ".clinerules"];
const USER_INSTRUCTIONS = [".claude/CLAUDE.md", ".codex/AGENTS.md", ".gemini/GEMINI.md"];

function collectInstructions(c: Ctx): InstructionFile[] {
  const out: InstructionFile[] = [];
  for (const f of PROJECT_INSTRUCTIONS) {
    const p = join(c.cwd, f);
    try {
      if (statSync(p).isFile()) out.push({ file: f, lines: lineCount(p), scope: "project" });
    } catch {
      // absent
    }
  }
  for (const d of RULE_DIRS) {
    try {
      for (const e of readdirSync(join(c.cwd, d), { withFileTypes: true })) {
        if (e.isFile() && /\.(md|mdc|txt)$/i.test(e.name)) out.push({ file: `${d}/${e.name}`, lines: lineCount(join(c.cwd, d, e.name)), scope: "project" });
      }
    } catch {
      // absent
    }
  }
  for (const f of USER_INSTRUCTIONS) {
    const p = join(c.home, f);
    if (existsSync(p)) out.push({ file: `~/${f}`, lines: lineCount(p), scope: "user" });
  }
  return out;
}

function settingsModel(s: unknown): string | undefined {
  return isObj(s) ? asStr(s.model) ?? (isObj(s.model) ? asStr(s.model.name) : undefined) : undefined;
}

function collectClaude(c: Ctx, env: NodeJS.ProcessEnv, r: Report): void {
  const dir = env.CLAUDE_CONFIG_DIR ?? join(c.home, ".claude");
  const files: [string, string][] = [
    ["user", join(dir, "settings.json")],
    ["project", join(c.cwd, ".claude", "settings.json")],
    ["local", join(c.cwd, ".claude", "settings.local.json")],
  ];
  const managed = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode/managed-settings.json" : process.platform === "win32" ? "C:\\Program Files\\ClaudeCode\\managed-settings.json" : "/etc/claude-code/managed-settings.json";
  files.push(["managed", managed]);
  const enabled = new Map<string, boolean>();
  for (const [scope, f] of files) {
    const s = c.read(f);
    if (!isObj(s)) continue;
    const extra: string[] = [];
    const perms = isObj(s.permissions) ? s.permissions : {};
    if (asStr(perms.defaultMode)) extra.push(`defaultMode ${asStr(perms.defaultMode)!}`);
    for (const k of ["allow", "ask", "deny"]) if (Array.isArray(perms[k])) extra.push(`${(perms[k] as unknown[]).length} ${k}`);
    if (s.disableAllHooks === true) extra.push("disableAllHooks");
    if (isObj(s.env)) extra.push(`env: ${Object.keys(s.env).length} var(s)`);
    const model = settingsModel(s);
    r.settings.push({ client: "Claude Code", scope, file: f, ...(model ? { model } : {}), ...(extra.length ? { extra: extra.join(", ") } : {}) });
    r.hooks.push(...hooksFrom(s.hooks, "Claude Code", scope, f));
    if (isObj(s.enabledPlugins)) for (const [k, v] of Object.entries(s.enabledPlugins)) enabled.set(k, v === true);
    if (isObj(s.mcpServers)) mcpMap(s.mcpServers, "Claude Code", scope, f, r.mcp);
  }
  // ~/.claude.json (or inside CLAUDE_CONFIG_DIR): user + local-scope MCP servers
  const stateFile = env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, ".claude.json") : join(c.home, ".claude.json");
  const st = c.read(stateFile);
  if (isObj(st)) {
    mcpMap(st.mcpServers, "Claude Code", "user", stateFile, r.mcp);
    if (isObj(st.projects)) {
      const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
      for (const [p, proj] of Object.entries(st.projects)) {
        if (norm(p) === norm(c.cwd) && isObj(proj)) mcpMap(proj.mcpServers, "Claude Code", "local", stateFile, r.mcp);
      }
    }
  }
  const mcpJson = c.read(join(c.cwd, ".mcp.json"));
  if (isObj(mcpJson)) mcpMap(mcpJson.mcpServers, "Claude Code", "project", join(c.cwd, ".mcp.json"), r.mcp);
  // plugins
  const installed = c.read(join(dir, "plugins", "installed_plugins.json"));
  const seen = new Set<string>();
  if (isObj(installed) && isObj(installed.plugins)) {
    for (const [key, v] of Object.entries(installed.plugins)) {
      const entries = Array.isArray(v) ? v : [v];
      for (const e of entries) {
        const [name, marketplace] = key.split("@");
        const ver = isObj(e) ? asStr(e.version) : undefined;
        const scope = isObj(e) ? asStr(e.scope) ?? "user" : "user";
        r.plugins.push({ client: "Claude Code", name: name ?? key, ...(marketplace ? { marketplace } : {}), ...(ver ? { version: ver } : {}), ...(enabled.has(key) ? { enabled: enabled.get(key)! } : {}), scope });
        seen.add(key);
      }
    }
  }
  for (const [key, on] of enabled) {
    if (seen.has(key)) continue;
    const [name, marketplace] = key.split("@");
    r.plugins.push({ client: "Claude Code", name: name ?? key, ...(marketplace ? { marketplace } : {}), enabled: on, scope: "settings" });
  }
}

function collectCodex(c: Ctx, env: NodeJS.ProcessEnv, r: Report): void {
  const dir = env.CODEX_HOME ?? join(c.home, ".codex");
  for (const [scope, f] of [["user", join(dir, "config.toml")], ["project", join(c.cwd, ".codex", "config.toml")]] as const) {
    const t = c.toml(f);
    if (!t) continue;
    const extra: string[] = [];
    for (const k of ["approval_policy", "sandbox_mode", "model_provider"]) if (typeof t[k] === "string") extra.push(`${k} ${String(t[k])}`);
    if (isObj(t.profiles)) extra.push(`${Object.keys(t.profiles).length} profile(s)`);
    r.settings.push({ client: "Codex", scope, file: f, ...(typeof t.model === "string" ? { model: t.model } : {}), ...(extra.length ? { extra: extra.join(", ") } : {}) });
    mcpMap(t.mcp_servers, "Codex", scope, f, r.mcp);
    if (isObj(t.hooks)) r.hooks.push(...hooksFrom(t.hooks, "Codex", scope, f));
  }
  const hj = c.read(join(dir, "hooks.json"));
  if (isObj(hj)) r.hooks.push(...hooksFrom(hj.hooks ?? hj, "Codex", "user", join(dir, "hooks.json")));
}

function collectJsonClients(c: Ctx, r: Report): void {
  const g = (client: string, scope: string, f: string, key = "mcpServers", hooks = false) => {
    const j = c.read(f);
    if (!isObj(j)) return;
    mcpMap(j[key], client, scope, f, r.mcp);
    if (hooks) r.hooks.push(...hooksFrom(j.hooks, client, scope, f));
    const model = settingsModel(j);
    if (client === "Gemini CLI" || model) r.settings.push({ client, scope, file: f, ...(model ? { model } : {}) });
  };
  g("Gemini CLI", "user", join(c.home, ".gemini", "settings.json"), "mcpServers", true);
  g("Gemini CLI", "project", join(c.cwd, ".gemini", "settings.json"), "mcpServers", true);
  g("Qwen Code", "user", join(c.home, ".qwen", "settings.json"), "mcpServers", true);
  g("Cursor", "user", join(c.home, ".cursor", "mcp.json"));
  g("Cursor", "project", join(c.cwd, ".cursor", "mcp.json"));
  g("VS Code", "project", join(c.cwd, ".vscode", "mcp.json"), "servers");
  g("Windsurf", "user", join(c.home, ".codeium", "windsurf", "mcp_config.json"));
  g("Copilot CLI", "user", join(c.home, ".copilot", "mcp-config.json"));
  for (const [scope, f] of [["user", join(c.home, ".cursor", "hooks.json")], ["project", join(c.cwd, ".cursor", "hooks.json")]] as const) {
    const j = c.read(f);
    if (isObj(j)) r.hooks.push(...hooksFrom(j.hooks, "Cursor", scope, f));
  }
  for (const [scope, dir] of [["user", join(c.home, ".config", "opencode")], ["project", c.cwd]] as const) for (const name of ["opencode.json", "opencode.jsonc"]) {
    const f = join(dir, name);
    const j = c.read(f);
    if (!isObj(j)) continue;
    mcpMap(j.mcp, "OpenCode", scope, f, r.mcp);
    const model = settingsModel(j);
    if (model) r.settings.push({ client: "OpenCode", scope, file: f, model });
  }
}

async function collectSystem(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, probe: Probe, versions: boolean): Promise<System> {
  const sys: System = { os: platform, release: release(), arch: process.arch, node: process.version };
  const sh = env.SHELL ?? env.ComSpec;
  if (sh) sys.shell = basename(sh.replace(/\\/g, "/")).replace(/\.exe$/i, "");
  if (env.TERM_PROGRAM) sys.terminal = env.TERM_PROGRAM + (env.TERM_PROGRAM_VERSION ? ` ${env.TERM_PROGRAM_VERSION}` : "");
  else if (env.WT_SESSION) sys.terminal = "Windows Terminal";
  if (env.CLAUDECODE === "1") sys.insideAgent = "Claude Code";
  else if (env.CODEX_SANDBOX || env.CODEX_MANAGED_BY_NPM || env.CODEX_THREAD_ID) sys.insideAgent = "Codex";
  else if (env.GEMINI_CLI === "1") sys.insideAgent = "Gemini CLI";
  else if (env.CURSOR_AGENT === "1" || env.CURSOR_TRACE_ID) sys.insideAgent = "Cursor";
  if (versions) {
    const g = which("git", env, platform);
    const v = g ? extractVersion(await probe(g, ["--version"])) : undefined;
    if (v) sys.git = v;
  }
  return sys;
}

/** Gather everything. Raw values: pass the result through `toMarkdown` / `toJson`, which redact. */
export async function collect(o: CollectOptions = {}): Promise<Report> {
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  const cwd = o.cwd ?? process.cwd();
  const platform = o.platform ?? process.platform;
  const probe = o.probe ?? defaultProbe;
  const versions = o.versions !== false;
  const c = new Ctx(home, cwd);
  const r: Report = {
    generator: o.generator ?? "agentinfo", system: await collectSystem(env, platform, probe, versions),
    agents: [], settings: [], mcp: [], hooks: [], plugins: [], instructions: [], warnings: c.warnings,
    aliases: Object.fromEntries((["CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const).filter((k) => env[k]).map((k) => [env[k]!, `$${k}`])),
  };
  const defs = AGENTS.filter((a) => !o.only || o.only.includes(a.id));
  r.agents = (await Promise.all(defs.map(async (d): Promise<Agent | undefined> => {
    const bin = d.bins.map((b) => which(b, env, platform)).find(Boolean);
    const configDir = d.dirs.map((x) => join(home, x)).find((p) => existsSync(p));
    if (!bin && !configDir) return undefined;
    const a: Agent = { id: d.id, name: d.name };
    if (bin) a.bin = bin;
    if (configDir) a.configDir = configDir;
    if (bin && versions) {
      const v = extractVersion(await probe(bin, ["--version"]));
      if (v) a.version = v;
    }
    return a;
  }))).filter((a): a is Agent => !!a);
  const want = (id: string) => !o.only || o.only.includes(id);
  if (want("claude")) collectClaude(c, env, r);
  if (want("codex")) collectCodex(c, env, r);
  collectJsonClients(c, r);
  if (o.only) {
    const names = new Set(AGENTS.filter((a) => o.only!.includes(a.id)).flatMap((a) => a.clients ?? [a.name]));
    const keep = (client: string) => names.has(client);
    r.mcp = r.mcp.filter((m) => keep(m.client));
    r.hooks = r.hooks.filter((h) => keep(h.client));
    r.settings = r.settings.filter((s) => keep(s.client));
    r.plugins = r.plugins.filter((p) => keep(p.client));
  }
  r.instructions = collectInstructions(c);
  return r;
}

export function currentUser(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}
