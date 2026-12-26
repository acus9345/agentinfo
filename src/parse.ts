import { isSecretName } from "./redact.js";

/** Tolerant parsers for the config formats agents use: JSON, JSONC (comments, trailing commas) and a TOML subset. */

export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  // trailing commas (outside strings: strings were copied verbatim, but a ",]" inside a string is rare enough to accept)
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function parseJsonc(text: string): unknown {
  const t = text.replace(/^\uFEFF/, "");
  try {
    return JSON.parse(t);
  } catch {
    return JSON.parse(stripJsonc(t));
  }
}

/** Thrown by parseToml for input it cannot read; `line` is 1-based. */
export class TomlError extends Error {
  constructor(message: string, readonly line?: number) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = "TomlError";
  }
}

const KEY_PART = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+)`;
const KEY_RE = new RegExp(String.raw`^\s*${KEY_PART}(?:\s*\.\s*${KEY_PART})*\s*$`);
const DATE_RE = /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$|^\d{2}:\d{2}:\d{2}(\.\d+)?$/;

export type TomlValue = string | number | boolean | TomlValue[] | { [k: string]: TomlValue };
export type TomlTable = { [k: string]: TomlValue };

function splitKey(k: string): string[] {
  const parts: string[] = [];
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(?:\.|$)/gy;
  let m: RegExpExecArray | null;
  while (re.lastIndex < k.length && (m = re.exec(k))) parts.push(m[1] ?? m[2] ?? m[3] ?? "");
  return parts;
}

function parseValue(src: string): TomlValue {
  const s = src.trim();
  if (s.startsWith('"""') || s.startsWith("'''")) {
    const fence = s.slice(0, 3);
    const end = s.indexOf(fence, 3);
    const body = s.slice(3, end < 0 ? undefined : end).replace(/^\r?\n/, "");
    if (fence === "'''") return body;
    const escaped = body.replace(/\\\r?\n\s*/g, "").replace(/\r?\n/g, "\\n").replace(/(^|[^\\])"/g, '$1\\"');
    try {
      return JSON.parse(`"${escaped}"`) as string;
    } catch {
      return body;
    }
  }
  if (s.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"/.exec(s);
    if (!m) throw new TomlError("unterminated string");
    if (s.slice(m[0].length).trim()) throw new TomlError(`unexpected text after string: ${s.slice(m[0].length).trim().slice(0, 20)}`);
    try {
      return m ? (JSON.parse(`"${m[1]!}"`) as string) : s;
    } catch {
      return m![1]!;
    }
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    if (end < 0) throw new TomlError("unterminated string");
    if (s.slice(end + 1).trim()) throw new TomlError(`unexpected text after string: ${s.slice(end + 1).trim().slice(0, 20)}`);
    return s.slice(1, end);
  }
  if (!s) throw new TomlError("missing value");
  if (s.startsWith("[") && !s.endsWith("]")) throw new TomlError("unterminated array");
  if (s.startsWith("{") && !s.endsWith("}")) throw new TomlError("unterminated inline table");
  if (s.startsWith("[")) return splitTop(s.slice(1, s.lastIndexOf("]"))).map(parseValue);
  if (s.startsWith("{")) {
    const t: TomlTable = {};
    for (const kv of splitTop(s.slice(1, s.lastIndexOf("}")))) {
      const eq = kv.indexOf("=");
      if (eq <= 0 || !KEY_RE.test(kv.slice(0, eq))) throw new TomlError(`bad inline table entry: ${kv.trim().slice(0, 30)}`);
      setPath(t, splitKey(kv.slice(0, eq)), parseValue(kv.slice(eq + 1)));
    }
    return t;
  }
  if (s === "true" || s === "false") return s === "true";
  if (DATE_RE.test(s)) return s;
  if (/^[+-]?(inf|nan)$/.test(s)) return Number(s.replace("inf", "Infinity").replace("nan", "NaN"));
  const num = Number(s.replace(/_/g, ""));
  if (Number.isNaN(num) || !/^[+-]?(0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[\d_]+(\.[\d_]+)?([eE][+-]?\d+)?)$/.test(s)) {
    throw new TomlError(`invalid value: ${s.slice(0, 30)}${/^[A-Za-z]/.test(s) ? " (strings need quotes)" : ""}`);
  }
  return num;
}

/** Split on top-level commas (outside quotes / brackets). */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "", q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      cur += c;
      if (c === "\\" && q === '"') cur += s[++i] ?? "";
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") {
      q = c;
      cur += c;
    } else if (c === "[" || c === "{") {
      depth++;
      cur += c;
    } else if (c === "]" || c === "}") {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      if (cur.trim()) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function setPath(t: TomlTable, path: string[], v: TomlValue): void {
  let cur = t;
  for (const p of path.slice(0, -1)) {
    const next = cur[p];
    if (!next || typeof next !== "object" || Array.isArray(next)) cur[p] = {};
    cur = cur[p] as TomlTable;
  }
  const last = path[path.length - 1];
  if (last !== undefined) cur[last] = v;
}

function stripComment(line: string): string {
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === "\\" && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

function balanced(s: string): boolean {
  let depth = 0, q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === "\\" && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
  }
  return depth <= 0 && !q;
}

/** Parse the TOML subset used by agent configs (tables, dotted keys, strings, arrays, inline tables). */
export function parseToml(text: string): TomlTable {
  const root: TomlTable = {};
  let table = root;
  let tablePath: string[] = [];
  // Error messages end up in public reports: leave out the text of values that may be secret.
  const describe = (message: string, key: string[] = []) =>
    [...tablePath, ...key].some((k) => isSecretName(k) || /^(?:env|environment|env_vars|(?:env_)?(?:http_)?headers)$/i.test(k)) ? message.replace(/: .*$/s, "") : message;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]!).trim();
    if (!line) continue;
    const lineNo = i + 1;
    const h = /^\[\[?\s*(.+?)\s*\]\]?$/.exec(line);
    if (line.startsWith("[") && (!h || !KEY_RE.test(h[1]!) || line.startsWith("[[") !== line.endsWith("]]"))) throw new TomlError(`bad table header: ${line.slice(0, 40)}`, lineNo);
    if (h) {
      const path = splitKey(h[1]!);
      const isArray = line.startsWith("[[");
      let cur = root;
      for (const [idx, p] of path.entries()) {
        if (isArray && idx === path.length - 1) {
          const arr = Array.isArray(cur[p]) ? (cur[p] as TomlValue[]) : (cur[p] = []);
          const t: TomlTable = {};
          (arr as TomlValue[]).push(t);
          cur = t;
        } else {
          let next = cur[p];
          // [[a]] then [a.b] or [[a.b]]: the last element of a
          if (Array.isArray(next)) next = next[next.length - 1];
          if (!next || typeof next !== "object" || Array.isArray(next)) next = cur[p] = {};
          cur = next;
        }
      }
      table = cur;
      tablePath = path;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0 || !KEY_RE.test(line.slice(0, eq))) throw new TomlError(describe(`expected key = value, got: ${line.slice(0, 40)}`), lineNo);
    let value = line.slice(eq + 1);
    const ml = /^\s*("""|''')/.exec(value);
    if (ml) {
      const fence = ml[1]!;
      const closed = () => value.trim().slice(3).includes(fence);
      while (!closed() && i + 1 < lines.length) value += "\n" + lines[++i]!;
      if (!closed()) throw new TomlError("unterminated multi-line string", lineNo);
    } else {
      while (!balanced(value) && i + 1 < lines.length) value += "\n" + stripComment(lines[++i]!);
      if (!balanced(value)) throw new TomlError("unterminated string or array", lineNo);
    }
    line = line.slice(0, eq);
    try {
      setPath(table, splitKey(line), parseValue(value));
    } catch (e) {
      if (e instanceof TomlError && e.line === undefined) throw new TomlError(describe(e.message, splitKey(line)), lineNo);
      throw e;
    }
  }
  return root;
}
