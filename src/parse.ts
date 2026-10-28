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
    try {
      return m ? (JSON.parse(`"${m[1]!}"`) as string) : s;
    } catch {
      return m![1]!;
    }
  }
  if (s.startsWith("'")) return s.slice(1, s.indexOf("'", 1));
  if (s.startsWith("[")) return splitTop(s.slice(1, s.lastIndexOf("]"))).map(parseValue);
  if (s.startsWith("{")) {
    const t: TomlTable = {};
    for (const kv of splitTop(s.slice(1, s.lastIndexOf("}")))) {
      const eq = kv.indexOf("=");
      if (eq > 0) setPath(t, splitKey(kv.slice(0, eq)), parseValue(kv.slice(eq + 1)));
    }
    return t;
  }
  if (s === "true" || s === "false") return s === "true";
  const num = Number(s.replace(/_/g, ""));
  return Number.isNaN(num) ? s : num;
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
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]!).trim();
    if (!line) continue;
    const h = /^\[\[?\s*(.+?)\s*\]\]?$/.exec(line);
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
          const next = cur[p];
          if (!next || typeof next !== "object" || Array.isArray(next)) cur[p] = {};
          cur = cur[p] as TomlTable;
        }
      }
      table = cur;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let value = line.slice(eq + 1);
    const ml = /^\s*("""|''')/.exec(value);
    if (ml) {
      const fence = ml[1]!;
      const closed = () => value.trim().slice(3).includes(fence);
      while (!closed() && i + 1 < lines.length) value += "\n" + lines[++i]!;
    } else {
      while (!balanced(value) && i + 1 < lines.length) value += "\n" + stripComment(lines[++i]!);
    }
    line = line.slice(0, eq);
    setPath(table, splitKey(line), parseValue(value));
  }
  return root;
}
