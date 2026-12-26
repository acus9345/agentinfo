/**
 * Redaction. Everything agentinfo prints passes through `redact`, so a report is safe to paste publicly:
 * no tokens, no env values, no home directory or user name, no URL credentials or query strings.
 */

export interface RedactContext {
  home?: string;
  user?: string;
  /** Project root, shown as "." */
  cwd?: string;
  /** Extra absolute paths to replace with a label, e.g. { "/opt/claude": "$CLAUDE_CONFIG_DIR" }. */
  aliases?: Record<string, string>;
}

export const REDACTED = "<redacted>";

/** Well-known credential shapes. */
const TOKEN_PATTERNS: RegExp[] = [
  /\bsk-(?:ant-|proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{16,}/g, // Anthropic / OpenAI / OpenRouter
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\b(?:xox[abeposr]|xapp)-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bya29\.[0-9A-Za-z_-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\b(?:pk|sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\b(?:gsk|xai|pplx|tvly|fc|figd|r8|sbp|shpat|sntry[su]|dop_v1|lsv2_[ps]t|PMAK|ATATT3x)[-_][A-Za-z0-9_-]{20,}/g, // Groq, xAI, Perplexity, Tavily, Firecrawl, Figma, ...
  /\bntn_[A-Za-z0-9]{30,}/g,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

const SECRET_WORDS = "token|secret|passw(?:or)?d|pwd|auth|credential|session|cookie|bearer|signature";
const SECRET_NAME = new RegExp(`(?:${SECRET_WORDS}|api[-_]?key|private[-_]?key|access[-_]?key|key$)`, "i");
// A secret name with its value: "apiKey": "x" in JSON (also escaped), X-Any-Token: x, $env:MY_KEY = "x"
const NAMED_SECRET = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])((?=[A-Za-z0-9_.-]*(?:${SECRET_WORDS}|key))[A-Za-z0-9_.-]+)(\\*["']?)(\s*[:=]\s*)(\\*"(?:[^"\\]|\\(?!"))*\\*"|\\*'[^']*'|[^\s"',;&|})\]]+)`,
  "gi",
);

export function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name);
}

const HOME_END = "(?=$|[\\\\/\"'\\s:;,)\\]}])";

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripUrl(u: string): string {
  // keep scheme://host[:port]/path, drop credentials, query and fragment; redact long opaque path segments
  let url = u;
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]*)/i.exec(u)?.[1] ?? "";
  // `user:pa/ss@host`: the text after the colon is no port, so an unencoded password runs up to the last "@"
  if (/^[^[@:]*:(?!\d*$)/.test(authority) && !authority.includes("@")) url = u.replace(/^([a-z][a-z0-9+.-]*:\/\/)\S*@/i, "$1");
  const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^/?#\s]*@)?([^/?#\s]*)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i.exec(url);
  if (!m) return url;
  const path = (m[3] ?? "").split("/").map((seg) => (seg.length >= 24 && /^[A-Za-z0-9_=%~+:-]+$/.test(seg) && /\d/.test(seg) ? REDACTED : seg)).join("/");
  return `${m[1]}${m[2]}${path}${m[4] ? "?" + REDACTED : ""}`;
}

/** Redact one string for public display. */
export function redact(input: string, ctx: RedactContext = {}): string {
  let s = input;
  for (const re of TOKEN_PATTERNS) s = s.replace(re, REDACTED);
  // URLs: credentials, query strings, opaque path tokens
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi, (u) => stripUrl(u));
  // Authorization headers / bearer values
  s = s.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${REDACTED}`);
  // --api-key X, --token=X, -H "Authorization: x"
  s = s.replace(/(--?[A-Za-z0-9-]*(?:token|secret|passw(?:or)?d|api-?key|apikey|auth|credential|key)[A-Za-z0-9-]*)(=|\s+)("[^"]*"|'[^']*'|\S+)/gi, `$1$2${REDACTED}`);
  s = s.replace(/((?:proxy-authorization|authorization|x-api-key|x-auth-token|api-key|set-cookie|cookie)\s*:\s*)("[^"]*"|'[^']*'|[^\s"',}]+(?:\s+[^\s"',}]+)?)/gi, `$1${REDACTED}`);
  // NAME=value where NAME looks secret, or any env assignment prefix (FOO=bar cmd)
  s = s.replace(/\b([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s;&|]+)/g, (all, k: string) => (isSecretName(k) || /^[A-Z][A-Z0-9_]*$/.test(k) ? `${k}=${REDACTED}` : all));
  // curl -u user:password
  s = s.replace(/((?:^|\s)(?:-u|--user)(?:=|\s+))("[^"]*:[^"]*"|'[^']*:[^']*'|[^\s:"']+:\S+)/g, `$1${REDACTED}`);
  s = s.replace(/(\$env:\w+\s*=\s*)("[^"]*"|'[^']*'|[^\s;]+)/gi, `$1${REDACTED}`);
  s = s.replace(NAMED_SECRET, (all, name: string, quote: string, sep: string, value: string) => {
    // `npm run auth:check` is a name, not a value
    if (!isSecretName(name) || (sep === ":" && !quote && !name.includes("-") && !/^\\*["']/.test(value))) return all;
    return `${name}${quote}${sep}${REDACTED}`;
  });
  // long high-entropy blobs
  s = s.replace(/\b[A-Fa-f0-9]{40,}\b/g, REDACTED);
  s = s.replace(/(?<![A-Za-z0-9/_.-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9/_.-])/g, (b) => (/\d/.test(b) && /[a-z]/.test(b) && /[A-Z]/.test(b) ? REDACTED : b));
  // paths
  for (const [p, label] of Object.entries(ctx.aliases ?? {}).sort((a, b) => b[0].length - a[0].length)) {
    if (p.length <= 1) continue;
    const flags = /^[A-Za-z]:/.test(p) ? "gi" : "g";
    s = s.replace(new RegExp(`${escapeRe(p)}${HOME_END}`, flags), label);
    const fwd = p.replace(/\\/g, "/");
    if (fwd !== p) s = s.replace(new RegExp(`${escapeRe(fwd)}${HOME_END}`, flags), label);
  }
  if (ctx.cwd && ctx.cwd.length > 1) {
    const cwdFlags = /^[A-Za-z]:/.test(ctx.cwd) ? "gi" : "g";
    s = s.replace(new RegExp(`${escapeRe(ctx.cwd)}${HOME_END}`, cwdFlags), ".");
    const fwdCwd = ctx.cwd.replace(/\\/g, "/");
    if (fwdCwd !== ctx.cwd) s = s.replace(new RegExp(`${escapeRe(fwdCwd)}${HOME_END}`, cwdFlags), ".");
  }
  if (ctx.home && ctx.home.length > 1) {
    s = s.replace(new RegExp(`${escapeRe(ctx.home)}${HOME_END}`, ctx.home.match(/^[A-Za-z]:/) ? "gi" : "g"), "~");
    const fwd = ctx.home.replace(/\\/g, "/");
    if (fwd !== ctx.home) s = s.replace(new RegExp(`${escapeRe(fwd)}${HOME_END}`, "gi"), "~");
  }
  s = s.replace(/(\/(?:home|Users)\/|[A-Za-z]:[\\/]+Users[\\/]+)([^/\\\s"']+)/gi, "$1<user>");
  // \b only knows ASCII letters, so it never matches next to the "é" of "josé"
  if (ctx.user && ctx.user.length > 2) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(ctx.user)}(?![\\p{L}\\p{N}_])`, "gu"), "<user>");
  return s.replace(/(?:<redacted>){2,}/g, REDACTED);
}

/** Markdown table cell: redacted, pipes escaped, newlines flattened, truncated. */
export function cell(v: string, ctx: RedactContext, max = 80): string {
  let s = redact(v, ctx).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").replace(/`/g, "'");
  if (s.length > max) s = s.slice(0, max - 1) + "…";
  return s;
}
