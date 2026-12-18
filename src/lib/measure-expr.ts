// 衍生度量表達式：只支援 [度量名稱]、數字、+ - * /、括號。唔係 DAX。

export type Ast =
  | { t: "num"; v: number }
  | { t: "ref"; name: string }
  | { t: "neg"; x: Ast }
  | { t: "bin"; op: "+" | "-" | "*" | "/"; l: Ast; r: Ast };

type Tok = { k: "num"; v: number } | { k: "ref"; v: string } | { k: "op"; v: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "[") {
      const end = src.indexOf("]", i + 1);
      if (end < 0) throw new Error("缺少右方括號 ]");
      const name = src.slice(i + 1, end).trim();
      if (!name) throw new Error("方括號入面冇度量名稱");
      toks.push({ k: "ref", v: name });
      i = end + 1;
    } else if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = Number(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error(`數字格式錯誤：${src.slice(i, j)}`);
      toks.push({ k: "num", v: n });
      i = j;
    } else if ("+-*/()".includes(ch)) {
      toks.push({ k: "op", v: ch });
      i++;
    } else if (ch === "（" || ch === "）") {
      toks.push({ k: "op", v: ch === "（" ? "(" : ")" });
      i++;
    } else if (ch === "×" || ch === "÷") {
      toks.push({ k: "op", v: ch === "×" ? "*" : "/" });
      i++;
    } else {
      throw new Error(`唔支援嘅字元「${ch}」。度量名稱要用 [ ] 包住，例如 [收入]。`);
    }
  }
  return toks;
}

export function parseExpr(src: string): { ok: true; ast: Ast } | { ok: false; error: string } {
  try {
    const toks = tokenize(src);
    if (toks.length === 0) return { ok: false, error: "請輸入公式，例如 ([收入] - [成本]) / [收入]" };
    let pos = 0;
    const peek = () => toks[pos];
    const parseExprR = (): Ast => {
      let left = parseTerm();
      while (peek() && peek().k === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = toks[pos++].v as "+" | "-";
        left = { t: "bin", op, l: left, r: parseTerm() };
      }
      return left;
    };
    const parseTerm = (): Ast => {
      let left = parseUnary();
      while (peek() && peek().k === "op" && (peek().v === "*" || peek().v === "/")) {
        const op = toks[pos++].v as "*" | "/";
        left = { t: "bin", op, l: left, r: parseUnary() };
      }
      return left;
    };
    const parseUnary = (): Ast => {
      const t = peek();
      if (t && t.k === "op" && t.v === "-") {
        pos++;
        return { t: "neg", x: parseUnary() };
      }
      return parseAtom();
    };
    const parseAtom = (): Ast => {
      const t = toks[pos++];
      if (!t) throw new Error("公式未完整");
      if (t.k === "num") return { t: "num", v: t.v };
      if (t.k === "ref") return { t: "ref", name: t.v };
      if (t.v === "(") {
        const e = parseExprR();
        const c = toks[pos++];
        if (!c || c.k !== "op" || c.v !== ")") throw new Error("缺少右括號 )");
        return e;
      }
      throw new Error(`位置不正確嘅符號「${t.v}」`);
    };
    const ast = parseExprR();
    if (pos < toks.length) throw new Error("公式有多餘嘅內容");
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function collectRefs(ast: Ast, out: string[] = []): string[] {
  if (ast.t === "ref") out.push(ast.name);
  else if (ast.t === "neg") collectRefs(ast.x, out);
  else if (ast.t === "bin") {
    collectRefs(ast.l, out);
    collectRefs(ast.r, out);
  }
  return out;
}

/** 將 AST 轉成 SQL，refSql 負責將度量名稱翻譯成 SQL 片段。除法一律用 NULLIF 避免除以 0。 */
export function astToSql(ast: Ast, refSql: (name: string) => string): string {
  switch (ast.t) {
    case "num":
      return String(ast.v);
    case "ref":
      return `(${refSql(ast.name)})`;
    case "neg":
      return `(-${astToSql(ast.x, refSql)})`;
    case "bin": {
      const l = astToSql(ast.l, refSql);
      const r = astToSql(ast.r, refSql);
      if (ast.op === "/") return `(${l} / NULLIF(${r}, 0))`;
      return `(${l} ${ast.op} ${r})`;
    }
  }
}
