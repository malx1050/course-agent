/**
 * 面向竞赛代码的轻量宏预处理：只展开源文件自己 #define 的对象宏/函数宏，
 * 保持行数不变（不引入/删除换行），用于让 tree-sitter 能解析 `rep(...)`、
 * `#define int long long` 等常见写法。不处理 #if/#ifdef、#include 与 ## / # 运算符。
 */

interface MacroDef {
  name: string;
  params: string[] | null;
  body: string;
}

export interface MacroExpansionResult {
  code: string;
  macroCount: number;
  expandedCount: number;
}

function parseDefineLine(full: string): MacroDef | null {
  const m = /^\s*#\s*define\s+([A-Za-z_]\w*)(\(([^)]*)\))?(.*)$/.exec(full);
  if (!m) return null;
  const name = m[1];
  const hasParams = Boolean(m[2]);
  const params = hasParams ? (m[3] ?? "").split(",").map((p) => p.trim()).filter(Boolean) : null;
  const body = (m[4] ?? "").trim();
  return { name, params, body };
}

function collectMacros(lines: string[]): { macros: Map<string, MacroDef>; cleaned: string[] } {
  const macros = new Map<string, MacroDef>();
  const cleaned = [...lines];
  let i = 0;
  while (i < lines.length) {
    if (/^\s*#\s*define\b/.test(lines[i])) {
      let full = lines[i];
      let j = i;
      while (/\\\s*$/.test(full) && j + 1 < lines.length) {
        full = full.replace(/\\\s*$/, " ");
        j += 1;
        full += lines[j];
      }
      const def = parseDefineLine(full);
      if (def && !def.name.includes("__")) macros.set(def.name, def);
      for (let k = i; k <= j; k += 1) cleaned[k] = "";
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return { macros, cleaned };
}

interface ArgsResult {
  args: string[];
  endIndex: number;
}

function parseArgs(text: string, start: number): ArgsResult | null {
  if (text[start] !== "(") return null;
  let i = start + 1;
  let depth = 1;
  let cur = "";
  const args: string[] = [];
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === quote && text[i - 1] !== "\\") quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        if (cur.trim() !== "" || args.length > 0) args.push(cur.trim());
        return { args, endIndex: i + 1 };
      }
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === "," && depth === 1) {
      args.push(cur.trim());
      cur = "";
      i += 1;
      continue;
    }
    cur += ch;
    i += 1;
  }
  return null;
}

function substitute(body: string, params: string[], args: string[]): string {
  if (!params.length) return body;
  let out = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < body.length && /[A-Za-z0-9_]/.test(body[j])) j += 1;
      const token = body.slice(i, j);
      const idx = params.indexOf(token);
      if (idx >= 0 && idx < args.length) out += args[idx];
      else out += token;
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

type CondFrame = {
  parentActive: boolean;
  anyTaken: boolean;
};

function evaluateCondition(expr: string, macros: Map<string, MacroDef>): boolean {
  const e = expr.trim();
  if (e === "0") return false;
  if (e === "1") return true;
  const definedMatch = /^(!\s*)?defined\s*\(\s*([A-Za-z_]\w*)\s*\)$/.exec(e);
  if (definedMatch) {
    const exists = macros.has(definedMatch[2]);
    return definedMatch[1] ? !exists : exists;
  }
  const definedBare = /^(!\s*)?defined\s+([A-Za-z_]\w*)$/.exec(e);
  if (definedBare) {
    const exists = macros.has(definedBare[2]);
    return definedBare[1] ? !exists : exists;
  }
  // 其它复杂条件：保守保留
  return true;
}

/**
 * 处理 #ifdef/#ifndef/#if 0/#if 1/defined(...) + #else/#elif/#endif，
 * 移除未生效分支（例如未定义的 MULTI_CASES 包裹的读入代码）。
 */
function applyConditionals(
  lines: string[],
  macros: Map<string, MacroDef>,
): { lines: string[]; activeFlags: boolean[] } {
  const out: string[] = [];
  const stack: CondFrame[] = [];
  let active = true;
  const activeFlags: boolean[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const trimmed = line.trim();
    const directive = /^#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*)$/.exec(trimmed);
    if (directive) {
      const kind = directive[1];
      const rest = (directive[2] ?? "").trim();
      if (kind === "ifdef" || kind === "ifndef" || kind === "if") {
        let cond: boolean;
        if (kind === "ifdef") cond = macros.has(rest.split(/\s+/)[0] ?? "");
        else if (kind === "ifndef") cond = !macros.has(rest.split(/\s+/)[0] ?? "");
        else cond = evaluateCondition(rest, macros);
        stack.push({ parentActive: active, anyTaken: cond });
        active = active && cond;
      } else if (kind === "else") {
        const frame = stack[stack.length - 1];
        if (frame) {
          active = frame.parentActive && !frame.anyTaken;
          frame.anyTaken = true;
        }
      } else if (kind === "elif") {
        const frame = stack[stack.length - 1];
        if (frame) {
          const cond = evaluateCondition(rest, macros);
          if (frame.anyTaken || !frame.parentActive) {
            active = false;
          } else {
            active = cond;
            if (cond) frame.anyTaken = true;
          }
        }
      } else if (kind === "endif") {
        const frame = stack.pop();
        if (frame) active = frame.parentActive;
      }
      out.push("");
      activeFlags.push(false);
      continue;
    }
    out.push(active ? line : "");
    activeFlags.push(active);
  }
  return { lines: out, activeFlags };
}

export function preprocessContestMacros(source: string): MacroExpansionResult {
  const rawLines = source.split("\n");
  const first = collectMacros(rawLines);
  const conditional = applyConditionals(rawLines, first.macros);
  const second = collectMacros(conditional.lines);
  const macros = second.macros;
  const code = second.cleaned.join("\n");
  let expandedCount = 0;

  function expand(text: string, depth: number, active: Set<string>): string {
    if (depth > 8) return text;
    let out = "";
    let i = 0;
    let state: "normal" | "line" | "block" | "string" | "char" = "normal";
    while (i < text.length) {
      const ch = text[i];
      // 预处理指令行：原样保留（不展开宏）
      if (state === "normal" && (i === 0 || text[i - 1] === "\n")) {
        const lineEnd = text.indexOf("\n", i);
        const end = lineEnd === -1 ? text.length : lineEnd;
        const line = text.slice(i, end);
        if (/^\s*#/.test(line)) {
          out += line;
          i = end;
          if (i < text.length) {
            out += "\n";
            i += 1;
          }
          continue;
        }
      }
      if (state === "line") {
        out += ch;
        i += 1;
        if (ch === "\n") state = "normal";
        continue;
      }
      if (state === "block") {
        out += ch;
        i += 1;
        if (ch === "*" && text[i] === "/") {
          out += "/";
          i += 1;
          state = "normal";
        }
        continue;
      }
      if (state === "string" || state === "char") {
        out += ch;
        i += 1;
        if (ch === "\\" && i < text.length) {
          out += text[i];
          i += 1;
        } else if ((state === "string" && ch === '"') || (state === "char" && ch === "'")) {
          state = "normal";
        } else if (ch === "\n") {
          state = "normal";
        }
        continue;
      }
      if (ch === "/" && text[i + 1] === "/") {
        out += "//";
        i += 2;
        state = "line";
        continue;
      }
      if (ch === "/" && text[i + 1] === "*") {
        out += "/*";
        i += 2;
        state = "block";
        continue;
      }
      if (ch === '"') {
        out += ch;
        i += 1;
        state = "string";
        continue;
      }
      if (ch === "'") {
        out += ch;
        i += 1;
        state = "char";
        continue;
      }
      if (/[0-9]/.test(ch)) {
        // 数字字面量（含 1ll / 1e9 / 0x1f / 1'000 等后缀），整体跳过，避免把后缀里的宏名展开
        let j = i + 1;
        while (j < text.length && /[A-Za-z0-9_.']/.test(text[j])) j += 1;
        out += text.slice(i, j);
        i = j;
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
        const ident = text.slice(i, j);
        const def = macros.get(ident);
        if (def && !active.has(def.name)) {
          if (def.params === null) {
            expandedCount += 1;
            out += expand(def.body, depth + 1, new Set([...active, def.name]));
            i = j;
            continue;
          }
          let k = j;
          while (k < text.length && /\s/.test(text[k])) k += 1;
          if (text[k] === "(") {
            const parsed = parseArgs(text, k);
            if (parsed) {
              let args = parsed.args;
              if (def.params.length === 1 && args.length === 0) args = [""];
              if (args.length === def.params.length) {
                const substituted = substitute(def.body, def.params, args.map((a) => expand(a, depth + 1, active)));
                expandedCount += 1;
                out += expand(substituted, depth + 1, new Set([...active, def.name]));
                i = parsed.endIndex;
                continue;
              }
            }
          }
        }
        out += ident;
        i = j;
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }

  const expanded = expand(code, 0, new Set());
  return { code: expanded, macroCount: macros.size, expandedCount };
}
