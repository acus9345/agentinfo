#!/usr/bin/env node
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { AGENTS, collect, currentUser } from "./collect.js";
import { redact } from "./redact.js";
import { toJson, toMarkdown } from "./report.js";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

const HELP = `agentinfo ${VERSION}: envinfo for AI coding agents

Prints a redacted Markdown report of installed agents and versions, MCP servers, hooks, plugins and
instruction files, ready to paste into a GitHub issue.

Usage:
  agentinfo [options]

Options:
      --details          wrap the report in a collapsible <details> block
      --json             redacted JSON instead of Markdown
      --only <ids>       comma list of: ${AGENTS.map((a) => a.id).join(", ")}
      --no-versions      do not run "<agent> --version" (only read config files)
  -C, --cwd <dir>        project directory to inspect (default: cwd)
  -h, --help / -v, --version

Redaction: tokens and keys (sk-, ghp_, xox*, AKIA, JWTs...), env values, URL credentials and query
strings, auth headers and flags, your home directory and user name. It never prints file contents.
Review the output before posting anyway.`;

interface Opts {
  details: boolean;
  json: boolean;
  versions: boolean;
  only?: string[];
  cwd: string;
}

class UsageError extends Error {}

function parse(argv: string[]): Opts | "help" | "version" {
  const o: Opts = { details: false, json: false, versions: true, cwd: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]!;
    let inline: string | undefined;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) {
      inline = a.slice(eq + 1);
      a = a.slice(0, eq);
    }
    const val = () => {
      const v = inline ?? argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case "-h": case "--help": return "help";
      case "-v": case "--version": return "version";
      case "--details": o.details = true; break;
      case "--json": o.json = true; break;
      case "--no-versions": o.versions = false; break;
      case "-C": case "--cwd": o.cwd = resolve(val()); break;
      case "--only": {
        const ids = val().split(",").map((x) => x.trim()).filter(Boolean);
        const bad = ids.filter((x) => !AGENTS.some((d) => d.id === x));
        if (bad.length || !ids.length) throw new UsageError(`unknown agent id(s): ${bad.join(", ") || "(empty)"}; known: ${AGENTS.map((d) => d.id).join(", ")}`);
        o.only = ids;
        break;
      }
      default: throw new UsageError(`unknown argument ${a}`);
    }
  }
  return o;
}

async function main(): Promise<number> {
  let o: ReturnType<typeof parse>;
  try {
    o = parse(process.argv.slice(2));
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`agentinfo: ${e.message}`);
      return 2;
    }
    throw e;
  }
  if (o === "help") return (console.log(HELP), 0);
  if (o === "version") return (console.log(VERSION), 0);
  const dir = statSync(o.cwd, { throwIfNoEntry: false });
  if (!dir) return (console.error(`agentinfo: directory not found: ${o.cwd}`), 1);
  if (!dir.isDirectory()) return (console.error(`agentinfo: not a directory: ${o.cwd}`), 1);
  const home = homedir();
  const user = currentUser();
  const report = await collect({ cwd: o.cwd, versions: o.versions, ...(o.only ? { only: o.only } : {}), generator: "agentinfo" });
  const ctx = { home, cwd: o.cwd, ...(user ? { user } : {}) };
  // warnings (e.g. a config file that failed to parse) also go to stderr, redacted like the report
  for (const w of report.warnings) process.stderr.write(`agentinfo: warning: ${redact(w, { ...ctx, aliases: report.aliases })}\n`);
  process.stdout.write(o.json ? JSON.stringify(toJson(report, ctx), null, 2) + "\n" : toMarkdown(report, { ...ctx, details: o.details, version: VERSION }));
  return 0;
}

main().then(
  (c) => { process.exitCode = c; },
  (e: unknown) => { console.error(`agentinfo: ${(e as Error).message}`); process.exitCode = 2; },
);
