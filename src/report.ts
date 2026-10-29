import type { Report } from "./collect.js";
import { cell, redact, type RedactContext } from "./redact.js";

export interface RenderOptions extends RedactContext {
  /** Wrap in a collapsible <details> block (nice in issues). */
  details?: boolean;
  /** Generator version shown in the header comment. */
  version?: string;
}

function table(head: string[], rows: string[][]): string[] {
  if (!rows.length) return ["_none found_"];
  return [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)];
}

/** GitHub-flavoured Markdown, fully redacted. */
export function toMarkdown(r: Report, opts: RenderOptions = {}): string {
  const o: RenderOptions = { ...opts, aliases: { ...r.aliases, ...opts.aliases } };
  const c = (s: string | undefined, max?: number) => (s ? cell(s, o, max) : "");
  const code = (s: string | undefined, max?: number) => (s ? `\`${c(s, max)}\`` : "");
  // file paths: redact first (aliases and home match the native form), then show forward slashes on every OS
  const path = (s: string | undefined, max?: number) => (s ? code(redact(s, o).replace(/\\/g, "/"), max) : "");
  const L: string[] = [];
  L.push(`<!-- ${r.generator}${o.version ? ` ${o.version}` : ""}: redacted report (no secrets, tokens, env values or home paths). Review before posting. -->`);
  if (o.details) L.push("<details><summary>Agent environment</summary>", "");
  L.push("### Agent environment", "");
  const s = r.system;
  const sys = [`${s.os} ${c(s.release)} (${s.arch})`, `Node ${s.node}`];
  if (s.shell) sys.push(c(s.shell));
  if (s.terminal) sys.push(c(s.terminal));
  if (s.git) sys.push(`git ${s.git}`);
  if (s.insideAgent) sys.push(`run from ${s.insideAgent}`);
  L.push(`**System:** ${sys.join(" · ")}`, "");

  L.push("**Agents**", "");
  L.push(...table(["Agent", "Version", "Binary", "Config dir"], r.agents.map((a) => [a.name, a.version ?? (a.bin ? "?" : "—"), a.bin ? path(a.bin, 60) : "not on PATH", a.configDir ? path(a.configDir) : "—"])));
  L.push("");
  if (r.settings.length) {
    L.push("**Settings files**", "");
    L.push(...table(["Client", "Scope", "File", "Model", "Notes"], r.settings.map((x) => [x.client, x.scope, path(x.file, 60), c(x.model), c(x.extra)])));
    L.push("");
  }
  L.push(`**MCP servers (${r.mcp.length})**`, "");
  L.push(...table(["Client", "Scope", "Name", "Transport", "Command / URL", "Env / headers"], r.mcp.map((m) => [
    m.client, m.scope, c(m.name, 40) + (m.disabled ? " (disabled)" : ""), m.transport, code(m.target, 70),
    [m.envCount ? `${m.envCount} env` : "", m.headerCount ? `${m.headerCount} header` : ""].filter(Boolean).join(", ") || "—",
  ])));
  L.push("");
  L.push(`**Hooks (${r.hooks.length})**`, "");
  L.push(...table(["Client", "Scope", "Event", "Matcher", "Handler"], r.hooks.map((h) => [
    h.client, h.scope, h.event, h.matcher ? code(h.matcher, 40) : "*", `${h.type !== "command" ? `${h.type}: ` : ""}${code(h.command, 100)}${h.async ? " (async)" : ""}`,
  ])));
  L.push("");
  L.push(`**Plugins (${r.plugins.length})**`, "");
  L.push(...table(["Client", "Plugin", "Marketplace", "Version", "Enabled"], r.plugins.map((p) => [p.client, c(p.name), c(p.marketplace), c(p.version), p.enabled === undefined ? "?" : p.enabled ? "yes" : "no"])));
  L.push("");
  L.push("**Instruction files**", "");
  L.push(...table(["File", "Scope", "Lines"], r.instructions.map((f) => [path(f.file), f.scope, String(f.lines)])));
  if (r.warnings.length) {
    L.push("", "**Warnings**", "");
    for (const w of r.warnings) L.push(`- ${c(w, 200)}`);
  }
  if (o.details) L.push("", "</details>");
  return L.join("\n") + "\n";
}

/** Deep-redacted copy for --json. */
export function toJson(report: Report, opts: RedactContext = {}): unknown {
  const { aliases, ...r } = report;
  const ctx: RedactContext = { ...opts, aliases: { ...aliases, ...opts.aliases } };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redact(v, ctx);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(r);
}
