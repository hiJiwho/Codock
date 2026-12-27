/**
 * Pure TypeScript/Blockly logic -> Flutter StatefulWidget Dart codegen.
 * 100% browser- and Node-safe: ZERO `typescript` import, ZERO Node-only imports.
 */

export interface CompiledFlutterLogic {
  hasLogic: boolean;
  hasRealHandlers: boolean;
  extraImports: string[];
  stateFieldsDart: string;
  lifecycleDart: string;
  helperMethodsDart: string;
  userFunctionsDart: string;
  handlersDart: string;
}

/**
 * CDK-R90-01 (U3): initial UI state gathered from the Craft UI JSON so the generated
 * `_getValue` / `_getText` helpers return the same value as the Web runtime before any
 * interaction (Web reads the DOM: checkbox `checked` → 'true'/'false', textContent → text).
 * Missing/empty maps leave the generated Dart byte-identical to R88b for apps without
 * switch or text components.
 */
export interface FlutterLogicUiSeed {
  /** CodockSwitch compId → initial `checked` state (Web getValue → String(el.checked)). */
  switchInitial?: Record<string, boolean>;
  /** Leaf text component compId → initial textContent (Web getText). */
  textInitial?: Record<string, string>;
  /** CodockStat compId → Web textContent is label + value while Flutter renders the value only. */
  statInitial?: Record<string, { label: string; value: string }>;
  /**
   * CDK-R93-01: initial `getValue` value for form fields — CodockInput / CodockTextarea
   * `defaultValue` and the first option of a CodockSelect (the Web runtime reads `el.value`, which
   * is the prefilled DOM value). Seeded into `_inputValues` so the TextField shows the default
   * text and `_getValue` answers it before any interaction. Only non-empty entries are emitted;
   * an empty map keeps `final Map<String, String> _inputValues = {};` byte-identical.
   */
  formInitial?: Record<string, string>;
}

/* ============================================================================
 * 1. Lexer
 * ========================================================================== */

type TokenKind =
  | 'ident'
  | 'number'
  | 'string'
  | 'template'
  | 'regex'
  | 'op'
  | 'punc'
  | 'eof';

interface TemplatePart {
  type: 'text' | 'expr';
  value: string;
}

interface Token {
  kind: TokenKind;
  value: string;
  parts?: TemplatePart[];
  /** R89 (CDK-R89-02): regex flags for `kind === 'regex'` tokens (e.g. `gi`). */
  flags?: string;
}

const MULTI_OPS = new Set([
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '=>',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '??=',
  '||=',
  '&&=',
  '?.',
]);

const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':']);
const PUNCS = new Set(['(', ')', '{', '}', '[', ']', ',', '.', ';']);

// R89 (CDK-R89-02): keywords after which a `/` starts a regex literal instead of division.
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'case', 'delete', 'void', 'throw',
  'new', 'else', 'do', 'yield', 'await',
]);

/**
 * R89 (CDK-R89-02): JS lexing rule for `/` — a regex literal may start a new expression, while
 * after a value-producing token (`x`, `1`, `)` , `]`, a string/template/regex, `++`/`--`) the same
 * character stays the division operator.
 */
function canStartRegexLiteral(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.kind === 'number' || prev.kind === 'string' || prev.kind === 'template' || prev.kind === 'regex') {
    return false;
  }
  if (prev.kind === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  if (prev.kind === 'punc') return prev.value !== ')' && prev.value !== ']';
  if (prev.kind === 'op') return prev.value !== '++' && prev.value !== '--';
  return true;
}

/**
 * R89 (CDK-R89-03): decodes one JavaScript escape sequence whose backslash is at `src[i]`.
 * Shared by the string and template literal scanners so `\xNN`, `\u{...}`, `\b`/`\f`/`\v`/`\0`
 * and line continuations decode to the same characters the JS engine would produce.
 */
function readStringEscape(src: string, i: number): { text: string; end: number } {
  const next = src[i + 1];
  if (next === undefined) return { text: '', end: i + 1 };
  // Line continuation: backslash + line terminator produces no character.
  if (next === '\n') return { text: '', end: i + 2 };
  if (next === '\r') return { text: '', end: src[i + 2] === '\n' ? i + 3 : i + 2 };
  if (next === '\u2028' || next === '\u2029') return { text: '', end: i + 2 };
  // \xNN
  if (next === 'x') {
    const hex = src.slice(i + 2, i + 4);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      return { text: String.fromCharCode(parseInt(hex, 16)), end: i + 4 };
    }
    return { text: 'x', end: i + 2 };
  }
  // \uHHHH and \u{H...}
  if (next === 'u') {
    if (src[i + 2] === '{') {
      const close = src.indexOf('}', i + 3);
      const hex = close === -1 ? '' : src.slice(i + 3, close);
      if (/^[0-9a-fA-F]{1,6}$/.test(hex)) {
        const cp = parseInt(hex, 16);
        if (cp <= 0x10ffff) return { text: String.fromCodePoint(cp), end: close + 1 };
      }
      return { text: 'u', end: i + 2 };
    }
    const hex = src.slice(i + 2, i + 6);
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      return { text: String.fromCharCode(parseInt(hex, 16)), end: i + 6 };
    }
    return { text: 'u', end: i + 2 };
  }
  if (next === 'n') return { text: '\n', end: i + 2 };
  if (next === 'r') return { text: '\r', end: i + 2 };
  if (next === 't') return { text: '\t', end: i + 2 };
  if (next === 'b') return { text: '\b', end: i + 2 };
  if (next === 'f') return { text: '\f', end: i + 2 };
  if (next === 'v') return { text: '\v', end: i + 2 };
  if (next === '0' && !/[0-9]/.test(src[i + 2] || '')) return { text: '\u0000', end: i + 2 };
  // Identity escape (\' \" \\ \$ \` and any other character): the character itself.
  return { text: next, end: i + 2 };
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // R89 (CDK-R89-02): regex literal (/pattern/flags). Falls through to the `/` operator when the
    // previous token cannot end a value or when the literal is not terminated on this line.
    if (ch === '/' && canStartRegexLiteral(tokens[tokens.length - 1])) {
      let j = i + 1;
      let pat = '';
      let inClass = false;
      let closed = false;
      while (j < n) {
        const c = src[j];
        if (c === '\\' && j + 1 < n) {
          pat += c + src[j + 1];
          j += 2;
          continue;
        }
        if (c === '\n' || c === '\r') break;
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          closed = true;
          break;
        }
        pat += c;
        j++;
      }
      if (closed) {
        j++; // closing slash
        let flags = '';
        while (j < n && /[a-z]/i.test(src[j])) {
          flags += src[j];
          j++;
        }
        tokens.push({ kind: 'regex', value: pat, flags });
        i = j;
        continue;
      }
    }

    // String literal ('...' or "...")
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let out = '';
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          const esc = readStringEscape(src, i);
          out += esc.text;
          i = esc.end;
        } else {
          out += src[i++];
        }
      }
      if (i < n) i++; // closing quote
      tokens.push({ kind: 'string', value: out });
      continue;
    }

    // Template literal (`...`)
    if (ch === '`') {
      i++;
      const parts: TemplatePart[] = [];
      let textBuf = '';
      while (i < n && src[i] !== '`') {
        if (src[i] === '\\' && i + 1 < n) {
          const esc = readStringEscape(src, i);
          textBuf += esc.text;
          i = esc.end;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          if (textBuf.length > 0) {
            parts.push({ type: 'text', value: textBuf });
            textBuf = '';
          }
          i += 2;
          let depth = 1;
          let exprBuf = '';
          while (i < n && depth > 0) {
            const c = src[i];
            if (c === "'" || c === '"' || c === '`') {
              const q = c;
              exprBuf += src[i++];
              while (i < n && src[i] !== q) {
                if (src[i] === '\\' && i + 1 < n) {
                  exprBuf += src[i] + src[i + 1];
                  i += 2;
                } else {
                  exprBuf += src[i++];
                }
              }
              if (i < n) exprBuf += src[i++];
              continue;
            }
            if (c === '/' && src[i + 1] === '/') {
              while (i < n && src[i] !== '\n') {
                exprBuf += src[i++];
              }
              continue;
            }
            if (c === '/' && src[i + 1] === '*') {
              exprBuf += src[i++] + src[i++];
              while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
                exprBuf += src[i++];
              }
              if (i + 1 < n) {
                exprBuf += src[i++] + src[i++];
              }
              continue;
            }
            if (c === '{') depth++;
            else if (c === '}') {
              depth--;
              if (depth === 0) {
                i++;
                break;
              }
            }
            exprBuf += src[i++];
          }
          parts.push({ type: 'expr', value: exprBuf });
        } else {
          textBuf += src[i++];
        }
      }
      if (textBuf.length > 0 || parts.length === 0) {
        parts.push({ type: 'text', value: textBuf });
      }
      if (i < n) i++; // closing backtick
      tokens.push({ kind: 'template', value: '', parts });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let start = i;
      if (ch === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        i += 2;
        while (i < n && /[0-9a-fA-F]/.test(src[i])) i++;
      } else {
        while (i < n && /[0-9]/.test(src[i])) i++;
        if (src[i] === '.' && /[0-9]/.test(src[i + 1] || '')) {
          i++;
          while (i < n && /[0-9]/.test(src[i])) i++;
        }
      }
      tokens.push({ kind: 'number', value: src.slice(start, i) });
      continue;
    }

    // Identifier / keyword
    if (/[a-zA-Z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[a-zA-Z0-9_$]/.test(src[i])) i++;
      tokens.push({ kind: 'ident', value: src.slice(start, i) });
      continue;
    }

    // 3-char operator
    const three = src.slice(i, i + 3);
    if (MULTI_OPS.has(three)) {
      tokens.push({ kind: 'op', value: three });
      i += 3;
      continue;
    }

    // 2-char operator
    const two = src.slice(i, i + 2);
    if (MULTI_OPS.has(two)) {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }

    if (SINGLE_OPS.has(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }

    if (PUNCS.has(ch)) {
      tokens.push({ kind: 'punc', value: ch });
      i++;
      continue;
    }

    // Unknown char: skip safely
    i++;
  }

  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

/* ============================================================================
 * 2. AST & Recursive-Descent Parser
 * ========================================================================== */

type Stmt =
  | { type: 'VarDecl'; kind: 'let' | 'const' | 'var'; name: string; init: Expr | null }
  | { type: 'FuncDecl'; name: string; params: string[]; isAsync: boolean; body: Stmt[] }
  | { type: 'IfStmt'; test: Expr; consequent: Stmt[]; alternate: Stmt[] | null }
  | { type: 'ForStmt'; init: Stmt | Expr | null; test: Expr | null; update: Expr | null; body: Stmt[] }
  | { type: 'ForOfStmt'; varName: string; iterable: Expr; body: Stmt[] }
  | { type: 'WhileStmt'; test: Expr; body: Stmt[] }
  | { type: 'DoWhileStmt'; body: Stmt[]; test: Expr }
  | { type: 'TryStmt'; tryBody: Stmt[]; catchParam: string | null; catchBody: Stmt[]; finallyBody: Stmt[] | null }
  | { type: 'SwitchStmt'; discriminant: Expr; cases: Array<{ test: Expr | null; body: Stmt[] }> }
  | { type: 'ReturnStmt'; argument: Expr | null }
  | { type: 'BreakStmt' }
  | { type: 'ContinueStmt' }
  | { type: 'BlockStmt'; body: Stmt[] }
  | { type: 'ExprStmt'; expr: Expr };

type Expr =
  | { type: 'Literal'; value: string | number | boolean | null }
  | { type: 'Template'; parts: Array<{ type: 'text'; value: string } | { type: 'expr'; expr: Expr }> }
  | { type: 'RegexLiteral'; pattern: string; flags: string }
  | { type: 'Identifier'; name: string }
  | { type: 'ArrayExpr'; elements: Expr[] }
  | { type: 'ObjectExpr'; properties: Array<{ key: string; value: Expr }> }
  | { type: 'ArrowFunc'; params: string[]; isAsync: boolean; body: Stmt[] | Expr }
  | { type: 'UnaryExpr'; op: string; arg: Expr }
  | { type: 'UpdateExpr'; op: '++' | '--'; arg: Expr; prefix: boolean }
  | { type: 'BinaryExpr'; op: string; left: Expr; right: Expr }
  | { type: 'LogicalExpr'; op: '&&' | '||' | '??'; left: Expr; right: Expr }
  | { type: 'AssignExpr'; op: string; left: Expr; right: Expr }
  | { type: 'ConditionalExpr'; test: Expr; consequent: Expr; alternate: Expr }
  | { type: 'AwaitExpr'; arg: Expr }
  | { type: 'CallExpr'; callee: Expr; args: Expr[]; optional?: boolean }
  | { type: 'MemberExpr'; object: Expr; property: string; computed: boolean; indexExpr?: Expr; optional?: boolean }
  | { type: 'NewExpr'; callee: Expr; args: Expr[] };

const MAX_PARSE_DEPTH = 128;

class Parser {
  private pos = 0;
  private depth: number;

  constructor(private readonly tokens: Token[], initialDepth = 0) {
    this.depth = initialDepth;
  }

  private enterDepth(): void {
    this.depth += 1;
    if (this.depth > MAX_PARSE_DEPTH) {
      throw new Error(`표현식/블록 중첩 깊이가 허용 한도(${MAX_PARSE_DEPTH})를 초과했습니다.`);
    }
  }

  private leaveDepth(): void {
    this.depth -= 1;
  }

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] || { kind: 'eof', value: '' };
  }

  private next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.pos++;
    return t;
  }

  private is(kind: TokenKind, value?: string): boolean {
    const t = this.peek();
    if (t.kind !== kind) return false;
    return value === undefined || t.value === value;
  }

  private match(kind: TokenKind, value?: string): boolean {
    if (this.is(kind, value)) {
      this.next();
      return true;
    }
    return false;
  }

  private expect(kind: TokenKind, value?: string): Token {
    if (this.is(kind, value)) return this.next();
    return this.peek();
  }

  /** Skip TypeScript type annotations such as `: number`, `: string[]`, `: Promise<void>`, `: Record<string, unknown>` */
  private skipTypeAnnotation(): void {
    if (!this.match('op', ':')) return;
    this.skipTypeExpr();
  }

  private skipTypeExpr(): void {
    let angleDepth = 0;
    let parenDepth = 0;
    let braceDepth = 0;
    let bracketDepth = 0;
    while (!this.is('eof')) {
      const t = this.peek();
      if (angleDepth === 0 && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
        if (
          (t.kind === 'op' && (t.value === '=' || t.value === '=>')) ||
          (t.kind === 'punc' && (t.value === ',' || t.value === ')' || t.value === ';' || t.value === '{' || t.value === '}'))
        ) {
          break;
        }
      }
      if (t.kind === 'op' && t.value === '<') angleDepth++;
      else if (t.kind === 'op' && t.value === '>' && angleDepth > 0) angleDepth--;
      else if (t.kind === 'punc' && t.value === '(') parenDepth++;
      else if (t.kind === 'punc' && t.value === ')' && parenDepth > 0) parenDepth--;
      else if (t.kind === 'punc' && t.value === '{') braceDepth++;
      else if (t.kind === 'punc' && t.value === '}' && braceDepth > 0) braceDepth--;
      else if (t.kind === 'punc' && t.value === '[') bracketDepth++;
      else if (t.kind === 'punc' && t.value === ']' && bracketDepth > 0) bracketDepth--;
      this.next();
    }
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.is('eof')) {
      if (this.match('punc', ';')) continue;
      // Skip `import ...` or `export` keywords cleanly
      if (this.is('ident', 'export')) {
        this.next();
        continue;
      }
      if (this.is('ident', 'import')) {
        while (!this.is('eof') && !this.is('punc', ';')) this.next();
        this.match('punc', ';');
        continue;
      }
      const before = this.pos;
      const stmts = this.parseStatementListItem();
      body.push(...stmts);
      if (this.pos === before) {
        this.next(); // prevent infinite loop on unexpected token
      }
    }
    return body;
  }

  private parseStatementListItem(): Stmt[] {
    const t = this.peek();
    if (t.kind === 'ident' && (t.value === 'let' || t.value === 'const' || t.value === 'var')) {
      return this.parseVarDecl(true);
    }
    const stmt = this.parseStatement();
    return stmt ? [stmt] : [];
  }

  private parseBlock(): Stmt[] {
    this.enterDepth();
    try {
      if (this.match('punc', '{')) {
        const body: Stmt[] = [];
        while (!this.is('eof') && !this.is('punc', '}')) {
          if (this.match('punc', ';')) continue;
          const before = this.pos;
          body.push(...this.parseStatementListItem());
          if (this.pos === before) this.next();
        }
        this.match('punc', '}');
        return body;
      }
      const single = this.parseStatementListItem();
      return single;
    } finally {
      this.leaveDepth();
    }
  }

  private parseVarDecl(consumeSemi: boolean): Stmt[] {
    const kind = this.next().value as 'let' | 'const' | 'var';
    const decls: Stmt[] = [];
    while (!this.is('eof')) {
      const nameTok = this.expect('ident');
      const name = nameTok.kind === 'ident' && nameTok.value ? nameTok.value : '_tmp';
      this.skipTypeAnnotation();
      let init: Expr | null = null;
      if (this.match('op', '=')) {
        init = this.parseExpression();
      }
      decls.push({ type: 'VarDecl', kind, name, init });
      if (!this.match('punc', ',')) break;
    }
    if (consumeSemi) this.match('punc', ';');
    return decls;
  }

  private parseParamList(): string[] {
    const params: string[] = [];
    this.expect('punc', '(');
    while (!this.is('eof') && !this.is('punc', ')')) {
      // Optional rest `...`
      if (this.is('punc', '.')) {
        while (this.match('punc', '.')) { /* skip */ }
      }
      if (this.is('ident')) {
        params.push(this.next().value);
        this.match('op', '?');
        this.skipTypeAnnotation();
        if (this.match('op', '=')) {
          this.parseAssignment();
        }
      } else {
        this.next();
      }
      if (!this.match('punc', ',')) break;
    }
    this.match('punc', ')');
    this.skipTypeAnnotation();
    return params;
  }

  private parseStatement(): Stmt | null {
    const t = this.peek();

    if (t.kind === 'punc' && t.value === '{') {
      return { type: 'BlockStmt', body: this.parseBlock() };
    }

    if (t.kind === 'ident') {
      if (t.value === 'async' && this.peek(1).kind === 'ident' && this.peek(1).value === 'function') {
        this.next();
        return this.parseFuncDecl(true);
      }
      if (t.value === 'function') {
        return this.parseFuncDecl(false);
      }
      if (t.value === 'if') return this.parseIfStmt();
      if (t.value === 'for') return this.parseForStmt();
      if (t.value === 'while') return this.parseWhileStmt();
      if (t.value === 'do') return this.parseDoWhileStmt();
      if (t.value === 'try') return this.parseTryStmt();
      if (t.value === 'switch') return this.parseSwitchStmt();
      if (t.value === 'return') {
        this.next();
        let argument: Expr | null = null;
        if (!this.is('punc', ';') && !this.is('punc', '}') && !this.is('eof')) {
          argument = this.parseExpression();
        }
        this.match('punc', ';');
        return { type: 'ReturnStmt', argument };
      }
      if (t.value === 'break') {
        this.next();
        this.match('punc', ';');
        return { type: 'BreakStmt' };
      }
      if (t.value === 'continue') {
        this.next();
        this.match('punc', ';');
        return { type: 'ContinueStmt' };
      }
    }

    const expr = this.parseExpression();
    this.match('punc', ';');
    return { type: 'ExprStmt', expr };
  }

  private parseFuncDecl(isAsync: boolean): Stmt {
    this.expect('ident', 'function');
    const name = this.is('ident') ? this.next().value : '_fn';
    const params = this.parseParamList();
    const body = this.parseBlock();
    return { type: 'FuncDecl', name, params, isAsync, body };
  }

  private parseIfStmt(): Stmt {
    this.expect('ident', 'if');
    this.expect('punc', '(');
    const test = this.parseExpression();
    this.match('punc', ')');
    const consequent = this.parseBlock();
    let alternate: Stmt[] | null = null;
    if (this.match('ident', 'else')) {
      alternate = this.parseBlock();
    }
    return { type: 'IfStmt', test, consequent, alternate };
  }

  private parseForStmt(): Stmt {
    this.expect('ident', 'for');
    this.expect('punc', '(');

    // Check for `for (const/let/var x of iterable)`
    const savePos = this.pos;
    if (
      this.is('ident') &&
      (this.peek().value === 'const' || this.peek().value === 'let' || this.peek().value === 'var') &&
      this.peek(1).kind === 'ident'
    ) {
      this.next(); // kind
      const varName = this.next().value;
      this.skipTypeAnnotation();
      if (this.match('ident', 'of')) {
        const iterable = this.parseExpression();
        this.match('punc', ')');
        const body = this.parseBlock();
        return { type: 'ForOfStmt', varName, iterable, body };
      }
      this.pos = savePos;
    }

    let init: Stmt | Expr | null = null;
    if (!this.is('punc', ';')) {
      if (
        this.is('ident') &&
        (this.peek().value === 'let' || this.peek().value === 'const' || this.peek().value === 'var')
      ) {
        const decls = this.parseVarDecl(false);
        init = decls[0] || null;
      } else {
        init = this.parseExpression();
      }
    }
    this.match('punc', ';');

    let test: Expr | null = null;
    if (!this.is('punc', ';')) {
      test = this.parseExpression();
    }
    this.match('punc', ';');

    let update: Expr | null = null;
    if (!this.is('punc', ')')) {
      update = this.parseExpression();
    }
    this.match('punc', ')');

    const body = this.parseBlock();
    return { type: 'ForStmt', init, test, update, body };
  }

  private parseWhileStmt(): Stmt {
    this.expect('ident', 'while');
    this.expect('punc', '(');
    const test = this.parseExpression();
    this.match('punc', ')');
    const body = this.parseBlock();
    return { type: 'WhileStmt', test, body };
  }

  private parseDoWhileStmt(): Stmt {
    this.expect('ident', 'do');
    const body = this.parseBlock();
    this.expect('ident', 'while');
    this.expect('punc', '(');
    const test = this.parseExpression();
    this.match('punc', ')');
    this.match('punc', ';');
    return { type: 'DoWhileStmt', body, test };
  }

  private parseTryStmt(): Stmt {
    this.expect('ident', 'try');
    const tryBody = this.parseBlock();
    let catchParam: string | null = null;
    let catchBody: Stmt[] = [];
    let finallyBody: Stmt[] | null = null;

    if (this.match('ident', 'catch')) {
      if (this.match('punc', '(')) {
        if (this.is('ident')) {
          catchParam = this.next().value;
          this.skipTypeAnnotation();
        }
        this.match('punc', ')');
      }
      catchBody = this.parseBlock();
    }
    if (this.match('ident', 'finally')) {
      finallyBody = this.parseBlock();
    }
    return { type: 'TryStmt', tryBody, catchParam, catchBody, finallyBody };
  }

  private parseSwitchStmt(): Stmt {
    this.enterDepth();
    try {
      this.expect('ident', 'switch');
      this.expect('punc', '(');
      const discriminant = this.parseExpression();
      this.expect('punc', ')');
      this.expect('punc', '{');
      const cases: Array<{ test: Expr | null; body: Stmt[] }> = [];
      while (!this.is('punc', '}') && !this.is('eof')) {
        let test: Expr | null = null;
        if (this.match('ident', 'case')) {
          test = this.parseExpression();
          this.expect('op', ':');
        } else if (this.match('ident', 'default')) {
          this.expect('op', ':');
        } else {
          this.next();
          continue;
        }
        const body: Stmt[] = [];
        while (
          !this.is('punc', '}') &&
          !this.is('eof') &&
          !this.is('ident', 'case') &&
          !this.is('ident', 'default')
        ) {
          if (this.match('punc', ';')) continue;
          const before = this.pos;
          const items = this.parseStatementListItem();
          if (items.length > 0) body.push(...items);
          if (this.pos === before) this.next();
        }
        cases.push({ test, body });
      }
      this.expect('punc', '}');
      return { type: 'SwitchStmt', discriminant, cases };
    } finally {
      this.leaveDepth();
    }
  }

  /* --- Expressions --- */

  parseExpression(): Expr {
    return this.parseAssignment();
  }

  private parseAssignment(): Expr {
    this.enterDepth();
    try {
      // Check for arrow function first: `async (...) =>` or `(...) =>` or `x =>`
      const arrow = this.tryParseArrowFunction();
      if (arrow) return arrow;

      const left = this.parseConditional();
      const t = this.peek();
      if (
        t.kind === 'op' &&
        (t.value === '=' || t.value === '+=' || t.value === '-=' || t.value === '*=' || t.value === '/=' || t.value === '%=' || t.value === '??=' || t.value === '||=' || t.value === '&&=')
      ) {
        const hasOptionalInTarget = (node: Expr): boolean => {
          if (node.type === 'MemberExpr') return Boolean(node.optional) || hasOptionalInTarget(node.object);
          if (node.type === 'CallExpr') return Boolean(node.optional) || hasOptionalInTarget(node.callee);
          return false;
        };
        if (hasOptionalInTarget(left)) {
          throw new Error('Optional chaining cannot appear on the left-hand side of an assignment');
        }
        this.next();
        const right = this.parseAssignment();
        return { type: 'AssignExpr', op: t.value, left, right };
      }
      return left;
    } finally {
      this.leaveDepth();
    }
  }

  private tryParseArrowFunction(): Expr | null {
    const save = this.pos;
    let isAsync = false;
    if (this.is('ident', 'async')) {
      isAsync = true;
      this.next();
    }

    // Single param without parens: `x => ...`
    if (this.is('ident') && this.peek(1).kind === 'op' && this.peek(1).value === '=>') {
      const param = this.next().value;
      this.next(); // =>
      const body = this.is('punc', '{') ? this.parseBlock() : this.parseAssignment();
      return { type: 'ArrowFunc', params: [param], isAsync, body };
    }

    // Parenthesized params: `(a, b): Promise<void> => ...`
    if (this.is('punc', '(')) {
      let depth = 0;
      let j = this.pos;
      let matched = false;
      while (j < this.tokens.length) {
        const tk = this.tokens[j];
        if (tk.kind === 'punc' && tk.value === '(') depth++;
        else if (tk.kind === 'punc' && tk.value === ')') {
          depth--;
          if (depth === 0) {
            j++;
            break;
          }
        }
        j++;
      }
      // Optional return type annotation before `=>`
      if (j < this.tokens.length && this.tokens[j].kind === 'op' && this.tokens[j].value === ':') {
        let aDepth = 0;
        j++;
        while (j < this.tokens.length) {
          const tk = this.tokens[j];
          if (aDepth === 0 && tk.kind === 'op' && tk.value === '=>') {
            matched = true;
            break;
          }
          if (aDepth === 0 && tk.kind === 'punc' && (tk.value === ';' || tk.value === '{' || tk.value === ')')) {
            break;
          }
          if (tk.kind === 'op' && tk.value === '<') aDepth++;
          else if (tk.kind === 'op' && tk.value === '>' && aDepth > 0) aDepth--;
          j++;
        }
      } else if (j < this.tokens.length && this.tokens[j].kind === 'op' && this.tokens[j].value === '=>') {
        matched = true;
      }

      if (matched) {
        const params = this.parseParamList();
        if (this.match('op', '=>')) {
          const body = this.is('punc', '{') ? this.parseBlock() : this.parseAssignment();
          return { type: 'ArrowFunc', params, isAsync, body };
        }
      }
    }

    this.pos = save;
    return null;
  }

  private parseConditional(): Expr {
    const test = this.parseNullish();
    if (this.match('op', '?')) {
      const consequent = this.parseAssignment();
      this.expect('op', ':');
      const alternate = this.parseAssignment();
      return { type: 'ConditionalExpr', test, consequent, alternate };
    }
    return test;
  }

  private parseNullish(): Expr {
    let left = this.parseLogicalOr();
    let chain = 0;
    while (this.match('op', '??')) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const right = this.parseLogicalOr();
      left = { type: 'LogicalExpr', op: '??', left, right };
    }
    return left;
  }

  private parseLogicalOr(): Expr {
    let left = this.parseLogicalAnd();
    let chain = 0;
    while (this.match('op', '||')) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const right = this.parseLogicalAnd();
      left = { type: 'LogicalExpr', op: '||', left, right };
    }
    return left;
  }

  private parseLogicalAnd(): Expr {
    let left = this.parseEquality();
    let chain = 0;
    while (this.match('op', '&&')) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const right = this.parseEquality();
      left = { type: 'LogicalExpr', op: '&&', left, right };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseRelational();
    let chain = 0;
    while (
      this.is('op', '===') ||
      this.is('op', '!==') ||
      this.is('op', '==') ||
      this.is('op', '!=')
    ) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const op = this.next().value;
      const right = this.parseRelational();
      left = { type: 'BinaryExpr', op, left, right };
    }
    return left;
  }

  private parseRelational(): Expr {
    let left = this.parseAdditive();
    let chain = 0;
    while (
      this.is('op', '<') ||
      this.is('op', '<=') ||
      this.is('op', '>') ||
      this.is('op', '>=')
    ) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const op = this.next().value;
      const right = this.parseAdditive();
      left = { type: 'BinaryExpr', op, left, right };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    let chain = 0;
    while (this.is('op', '+') || this.is('op', '-')) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const op = this.next().value;
      const right = this.parseMultiplicative();
      left = { type: 'BinaryExpr', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    let chain = 0;
    while (this.is('op', '*') || this.is('op', '/') || this.is('op', '%')) {
      if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
      const op = this.next().value;
      const right = this.parseUnary();
      left = { type: 'BinaryExpr', op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    this.enterDepth();
    try {
      if (this.match('ident', 'await')) {
        return { type: 'AwaitExpr', arg: this.parseUnary() };
      }
      if (this.match('ident', 'typeof')) {
        return { type: 'UnaryExpr', op: 'typeof', arg: this.parseUnary() };
      }
      if (this.is('op', '++') || this.is('op', '--')) {
        const op = this.next().value as '++' | '--';
        return { type: 'UpdateExpr', op, arg: this.parseUnary(), prefix: true };
      }
      if (this.is('op', '!') || this.is('op', '-') || this.is('op', '+')) {
        const op = this.next().value;
        return { type: 'UnaryExpr', op, arg: this.parseUnary() };
      }
      if (this.match('ident', 'new')) {
        const callee = this.parsePrimary();
        let args: Expr[] = [];
        if (this.is('punc', '(')) {
          args = this.parseCallArgs();
        }
        // R89 (CDK-R89-02): a `new` expression can be followed by member access / calls
        // (`new RegExp("a").test(s)`), so continue through the postfix chain instead of
        // returning the bare construction and leaving `.test(s)` as stray statements.
        return this.parsePostfix({ type: 'NewExpr', callee, args });
      }
      return this.parsePostfix();
    } finally {
      this.leaveDepth();
    }
  }

  private parsePostfix(initial?: Expr): Expr {
    let expr = initial ?? this.parsePrimary();
    let chain = 0;
    while (true) {
      const isOptional = this.match('op', '?.');
      if (isOptional && this.match('punc', '[')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const indexExpr = this.parseExpression();
        this.match('punc', ']');
        expr = { type: 'MemberExpr', object: expr, property: '', computed: true, optional: true, indexExpr };
      } else if (isOptional && this.is('punc', '(')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const args = this.parseCallArgs();
        expr = { type: 'CallExpr', callee: expr, args, optional: true };
      } else if (isOptional || this.match('punc', '.')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const prop = this.is('ident') ? this.next().value : '';
        expr = { type: 'MemberExpr', object: expr, property: prop, computed: false, optional: isOptional };
      } else if (this.match('punc', '[')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const indexExpr = this.parseExpression();
        this.match('punc', ']');
        expr = { type: 'MemberExpr', object: expr, property: '', computed: true, indexExpr };
      } else if (this.is('punc', '(')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const args = this.parseCallArgs();
        expr = { type: 'CallExpr', callee: expr, args };
      } else if (this.is('op', '++') || this.is('op', '--')) {
        if (++chain > MAX_PARSE_DEPTH) throw new Error('Expression nesting depth limit exceeded');
        const op = this.next().value as '++' | '--';
        expr = { type: 'UpdateExpr', op, arg: expr, prefix: false };
      } else if (this.is('ident', 'as')) {
        this.next();
        this.skipTypeExpr();
      } else {
        break;
      }
    }
    return expr;
  }

  private parseCallArgs(): Expr[] {
    const args: Expr[] = [];
    this.expect('punc', '(');
    while (!this.is('eof') && !this.is('punc', ')')) {
      args.push(this.parseExpression());
      if (!this.match('punc', ',')) break;
    }
    this.match('punc', ')');
    return args;
  }

  private parsePrimary(): Expr {
    const t = this.peek();

    if (t.kind === 'number') {
      this.next();
      return { type: 'Literal', value: Number(t.value) };
    }
    if (t.kind === 'string') {
      this.next();
      return { type: 'Literal', value: t.value };
    }
    if (t.kind === 'template') {
      this.next();
      const parts = (t.parts || []).map((part) => {
        if (part.type === 'text') {
          return { type: 'text' as const, value: part.value };
        }
        const subParser = new Parser(tokenize(part.value), this.depth);
        return { type: 'expr' as const, expr: subParser.parseExpression() };
      });
      return { type: 'Template', parts };
    }
    if (t.kind === 'regex') {
      this.next();
      return { type: 'RegexLiteral', pattern: t.value, flags: t.flags || '' };
    }
    if (t.kind === 'ident') {
      if (t.value === 'true') {
        this.next();
        return { type: 'Literal', value: true };
      }
      if (t.value === 'false') {
        this.next();
        return { type: 'Literal', value: false };
      }
      if (t.value === 'null' || t.value === 'undefined') {
        this.next();
        return { type: 'Literal', value: null };
      }
      if (t.value === 'function' || (t.value === 'async' && this.peek(1).value === 'function')) {
        let isAsync = false;
        if (t.value === 'async') {
          isAsync = true;
          this.next();
        }
        this.expect('ident', 'function');
        if (this.is('ident')) this.next(); // optional function name
        const params = this.parseParamList();
        const body = this.parseBlock();
        return { type: 'ArrowFunc', params, isAsync, body };
      }
      this.next();
      return { type: 'Identifier', name: t.value };
    }

    if (this.match('punc', '(')) {
      const inner = this.parseExpression();
      this.match('punc', ')');
      return inner;
    }

    if (this.match('punc', '[')) {
      const elements: Expr[] = [];
      while (!this.is('eof') && !this.is('punc', ']')) {
        elements.push(this.parseExpression());
        if (!this.match('punc', ',')) break;
      }
      this.match('punc', ']');
      return { type: 'ArrayExpr', elements };
    }

    if (this.match('punc', '{')) {
      const properties: Array<{ key: string; value: Expr }> = [];
      while (!this.is('eof') && !this.is('punc', '}')) {
        let key = '';
        let keyIsIdent = false;
        if (this.is('ident') || this.is('string') || this.is('number')) {
          const keyTok = this.next();
          key = keyTok.value;
          keyIsIdent = keyTok.kind === 'ident';
        } else {
          this.next();
          continue;
        }
        let value: Expr;
        if (this.match('op', ':')) {
          value = this.parseExpression();
        } else if (keyIsIdent) {
          // shorthand `{ x }`
          value = { type: 'Identifier', name: key };
        } else {
          value = { type: 'Literal', value: null };
        }
        properties.push({ key, value });
        if (!this.match('punc', ',')) break;
      }
      this.match('punc', '}');
      return { type: 'ObjectExpr', properties };
    }

    this.next();
    return { type: 'Literal', value: null };
  }
}

/* ============================================================================
 * 3. Analyzer & Dart Emitter
 * ========================================================================== */

const DART_RESERVED = new Set([
  'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch',
  'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic',
  'else', 'enum', 'export', 'extends', 'extension', 'external', 'factory', 'false',
  'final', 'finally', 'for', 'Function', 'get', 'hide', 'if', 'implements', 'import',
  'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'of', 'on',
  'operator', 'part', 'required', 'rethrow', 'return', 'sealed', 'set', 'show',
  'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef',
  'var', 'void', 'when', 'while', 'with', 'yield',
  // Flutter State member names and generated Codock State internals to avoid shadowing
  'context', 'widget', 'mounted', 'setState', 'build', 'initState', 'dispose',
  '_stateText', '_inputValues', '_switchValues', '_visibleMap', '_progressValues',
  '_textControllers', '_textControllerFor',
  '_imageValues', '_bgValues', '_localKv', '_timers', '_eventListeners', '_onStart',
  '_handleAction', '_handleChange', '_isVisible', '_toText', '_toNum', '_toBool',
  '_safeMathRound', '_codockIsHost', '_codockEmit', '_codockOn', '_codockOff',
  '_bodockHostCall', '_bodockHostCallSync', '_bodockShowToast', '_bodockShowAlert',
  '_bodockOpenUrl', '_bodockCopyClipboard',
  '_startInterval', '_isTruthy', '_toSafeInt', '_add', '_typeof', '_o', '_fn', '_t', '_k',
  '_setText', '_getText', '_setVisible', '_setValue', '_getValue', '_setProgress',
  '_showUnavailable', '_bodockIpcCall', '_bodockToast', '_bodockSync',
  '_bodockKvSet', '_bodockKvGet', '_bodockKvRemove', '_bodockNeisCall',
  '_bodockSysApiDirectCall', '_bodockSysApiCall', '_codockShowUnsupportedPopup',
  '_codockDual', '_codockNow', '_math',
  '_slice', '_toFixed', '_codockRegExp', '_regexTest', '_cmpStr', '_sortList', '_splice', '_shift', '_unshift',
  // Core Dart type names referenced in generated State class fields/signatures
  'String', 'int', 'double', 'num', 'bool', 'List', 'Map', 'Set', 'Future', 'Duration', 'Timer', 'Object', 'Iterable',
]);

const DART_HARD_KEYWORDS = new Set([
  'assert', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'do',
  'else', 'enum', 'extends', 'false', 'final', 'finally', 'for', 'if', 'in', 'is',
  'new', 'null', 'rethrow', 'return', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'var', 'void', 'while', 'with',
]);

function safeDartIdent(name: string): string {
  if (typeof name !== 'string' || !name) return '_v';
  const clean = name.replace(/[^a-zA-Z0-9_$]/g, '_');
  if (!clean) return '_v';
  if (
    /^[0-9]/.test(clean) ||
    DART_RESERVED.has(clean) ||
    clean.startsWith('_onClick_') ||
    clean.startsWith('_onChange_')
  ) {
    return `_v_${clean}`;
  }
  return clean;
}

function escapeDartStr(s: string): string {
  // CDK-R67-01: parity with ir-core escapeDart — escape Bidi/zero-width/C0/C1/lone-surrogates
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\$/g, '\\$')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff\uD800-\uDFFF]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
}

function safeMethodSuffix(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9_]/g, '_');
  return clean || 'comp';
}

function getMemberChain(expr: Expr): string[] | null {
  if (expr.type === 'Identifier') return [expr.name];
  if (expr.type === 'MemberExpr' && !expr.computed && !expr.optional) {
    const base = getMemberChain(expr.object);
    if (base) return [...base, expr.property];
  }
  return null;
}

/**
 * F2 (Track 32 / Round 83): best-effort static path for optional/computed member
 * chains (e.g. `codock?.node?.writeFile` → `codock.node.writeFile`, `codock['net']['fetchText']`).
 */
function getStaticMemberPath(expr: Expr): string | null {
  if (expr.type === 'Identifier') return expr.name;
  if (expr.type === 'MemberExpr') {
    const base = getStaticMemberPath(expr.object);
    if (!base) return null;
    if (!expr.computed) return `${base}.${expr.property}`;
    if (
      expr.indexExpr &&
      expr.indexExpr.type === 'Literal' &&
      (typeof expr.indexExpr.value === 'string' || typeof expr.indexExpr.value === 'number')
    ) {
      return `${base}.${String(expr.indexExpr.value)}`;
    }
    return base;
  }
  return null;
}

function isCodockNamespaceRoot(root: string | null): boolean {
  return root === 'codock' || root === 'codockDesktop' || root === 'BodockSDK';
}

function containsAwaitInExpr(expr: Expr | null | undefined): boolean {
  if (!expr) return false;
  switch (expr.type) {
    case 'AwaitExpr':
      return true;
    case 'Template':
      return expr.parts.some((p) => p.type === 'expr' && containsAwaitInExpr(p.expr));
    case 'ArrayExpr':
      return expr.elements.some((e) => containsAwaitInExpr(e));
    case 'ObjectExpr':
      return expr.properties.some((p) => containsAwaitInExpr(p.value));
    case 'UnaryExpr':
    case 'UpdateExpr':
      return containsAwaitInExpr(expr.arg);
    case 'BinaryExpr':
    case 'LogicalExpr':
    case 'AssignExpr':
      return containsAwaitInExpr(expr.left) || containsAwaitInExpr(expr.right);
    case 'ConditionalExpr':
      return (
        containsAwaitInExpr(expr.test) ||
        containsAwaitInExpr(expr.consequent) ||
        containsAwaitInExpr(expr.alternate)
      );
    case 'CallExpr':
    case 'NewExpr':
      return (
        containsAwaitInExpr(expr.callee) ||
        expr.args.some((a) => containsAwaitInExpr(a))
      );
    case 'MemberExpr':
      return containsAwaitInExpr(expr.object) || containsAwaitInExpr(expr.indexExpr);
    case 'ArrowFunc':
      return false; // inner arrow has its own async scope
    default:
      return false;
  }
}

function containsAwaitInStmts(stmts: Stmt[] | null | undefined): boolean {
  if (!stmts) return false;
  for (const s of stmts) {
    switch (s.type) {
      case 'VarDecl':
        if (containsAwaitInExpr(s.init)) return true;
        break;
      case 'ExprStmt':
        if (containsAwaitInExpr(s.expr)) return true;
        break;
      case 'ReturnStmt':
        if (containsAwaitInExpr(s.argument)) return true;
        break;
      case 'IfStmt':
        if (
          containsAwaitInExpr(s.test) ||
          containsAwaitInStmts(s.consequent) ||
          containsAwaitInStmts(s.alternate)
        ) {
          return true;
        }
        break;
      case 'ForStmt':
        if (
          (s.init && 'type' in s.init && s.init.type === 'VarDecl'
            ? containsAwaitInExpr(s.init.init)
            : containsAwaitInExpr(s.init as Expr | null)) ||
          containsAwaitInExpr(s.test) ||
          containsAwaitInExpr(s.update) ||
          containsAwaitInStmts(s.body)
        ) {
          return true;
        }
        break;
      case 'ForOfStmt':
        if (containsAwaitInExpr(s.iterable) || containsAwaitInStmts(s.body)) return true;
        break;
      case 'WhileStmt':
      case 'DoWhileStmt':
        if (containsAwaitInExpr(s.test) || containsAwaitInStmts(s.body)) return true;
        break;
      case 'TryStmt':
        if (
          containsAwaitInStmts(s.tryBody) ||
          containsAwaitInStmts(s.catchBody) ||
          containsAwaitInStmts(s.finallyBody)
        ) {
          return true;
        }
        break;
      case 'SwitchStmt':
        if (
          containsAwaitInExpr(s.discriminant) ||
          s.cases.some((c) => (c.test ? containsAwaitInExpr(c.test) : false) || containsAwaitInStmts(c.body))
        ) {
          return true;
        }
        break;
      case 'BlockStmt':
        if (containsAwaitInStmts(s.body)) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

function isBooleanExpr(expr: Expr): boolean {
  if (expr.type === 'Literal' && typeof expr.value === 'boolean') return true;
  if (expr.type === 'UnaryExpr' && expr.op === '!') return true;
  if (
    expr.type === 'BinaryExpr' &&
    ['===', '!==', '==', '!=', '<', '<=', '>', '>='].includes(expr.op)
  ) {
    return true;
  }
  if (expr.type === 'LogicalExpr' && (expr.op === '&&' || expr.op === '||')) {
    return isBooleanExpr(expr.left) && isBooleanExpr(expr.right);
  }
  return false;
}

function isNumericLiteral(expr: Expr): boolean {
  if (expr.type === 'Literal' && typeof expr.value === 'number') return true;
  if (expr.type === 'UnaryExpr' && expr.op === '-' && isNumericLiteral(expr.arg)) return true;
  return false;
}

/**
 * CDK-R90-01 (Track 51): true when an expression is definitely a string in the generated Dart.
 * JS allows relational operators on strings (`String(a) > String(b)` — Blockly's own
 * `listsGetSortCompare` TEXT/IGNORE_CASE branches do this), but Dart has no `>` on `String`
 * (`The operator '>' isn't defined for the type 'String'` → flutter analyze error). Such
 * comparisons are routed through `_cmpStr(a, b)` (code-unit order, same as JS).
 */
function isStringExpr(expr: Expr): boolean {
  if (expr.type === 'Literal' && typeof expr.value === 'string') return true;
  if (expr.type === 'Template') return true;
  if (expr.type === 'AwaitExpr') return isStringExpr(expr.arg);
  if (expr.type === 'CallExpr') {
    if (expr.callee.type === 'Identifier' && expr.callee.name === 'String') return true;
    if (expr.callee.type === 'MemberExpr' && !expr.callee.computed) {
      const prop = expr.callee.property;
      if (
        prop === 'toLowerCase' ||
        prop === 'toUpperCase' ||
        prop === 'trim' ||
        prop === 'toString' ||
        prop === 'join' ||
        prop === 'substring' ||
        prop === 'charAt' ||
        prop === 'padStart' ||
        prop === 'padEnd'
      ) {
        return true;
      }
    }
  }
  if (expr.type === 'BinaryExpr' && expr.op === '+') {
    return isStringExpr(expr.left) || isStringExpr(expr.right);
  }
  if (expr.type === 'ConditionalExpr') {
    return isStringExpr(expr.consequent) && isStringExpr(expr.alternate);
  }
  return false;
}

interface EmitFlags {
  usesMath: boolean;
  usesAsyncTimer: boolean;
  usesToText: boolean;
  usesToNum: boolean;
  usesToSafeInt: boolean;
  usesSafeMathRound: boolean;
  usesIsTruthy: boolean;
  usesTypeof: boolean;
  usesAdd: boolean;
  usesCmpStr: boolean;
  usesSortList: boolean;
  usesSetText: boolean;
  usesGetText: boolean;
  usesSetVisible: boolean;
  usesSetValue: boolean;
  usesGetValue: boolean;
  usesSetProgress: boolean;
  usesToast: boolean;
  usesKv: boolean;
  usesNeis: boolean;
  usesSysApi: boolean;
  usesHostCall: boolean;
  usesDual: boolean;
  usesUnsupportedPopup: boolean;
  usesNow: boolean;
  usesBodockSyncDirect: boolean;
  usesUnsupportedCodockApi: boolean;
  // R89: JS built-ins that need a Dart helper (`.slice()`, `.toFixed()`, RegExp literals/`.test()`)
  usesSlice: boolean;
  usesToFixed: boolean;
  usesRegex: boolean;
  usesRegexTest: boolean;
  // Round 94 (CDK-R94-02): JS Array mutation built-ins Blockly emits for list REMOVE / GET_REMOVE /
  // INSERT (`splice`, `shift`, `unshift`) have no Dart counterpart on List.
  usesSplice: boolean;
  usesShift: boolean;
  usesUnshift: boolean;
}

class DartEmitter {
  readonly flags: EmitFlags = {
    usesMath: false,
    usesAsyncTimer: false,
    usesToText: false,
    usesToNum: false,
    usesToSafeInt: false,
    usesSafeMathRound: false,
    usesIsTruthy: false,
    usesTypeof: false,
    usesAdd: false,
    usesCmpStr: false,
    usesSortList: false,
    usesSetText: false,
    usesGetText: false,
    usesSetVisible: false,
    usesSetValue: false,
    usesGetValue: false,
    usesSetProgress: false,
    usesToast: false,
    usesKv: false,
    usesNeis: false,
    usesSysApi: false,
    usesHostCall: false,
    usesDual: false,
    usesUnsupportedPopup: false,
    usesNow: false,
    usesBodockSyncDirect: false,
    usesUnsupportedCodockApi: false,
    usesSlice: false,
    usesToFixed: false,
    usesRegex: false,
    usesRegexTest: false,
    usesSplice: false,
    usesShift: false,
    usesUnshift: false,
  };

  /**
   * F2 (Track 32 / Round 83): emits a diagnostic no-op stub instead of a raw `codock`
   * identifier so web-only APIs can never break `flutter analyze` / dart_eval.
   */
  emitUnsupportedCodockExpr(api: string): string {
    this.flags.usesUnsupportedCodockApi = true;
    return `_codockUnsupported('${escapeDartStr(api || 'codock')}')`;
  }

  /**
   * R85 (CDK-R85-01): true when the emitted Dart expression is nothing but an
   * unsupported-`codock.*` stub (`_codockUnsupported('...')`, optionally wrapped in
   * parentheses / `await`). Member access on that stub (`(...).mode`, `.sizeClass`) would
   * dereference `null` at runtime because the stub returns `null` (e.g. the Bo-dock SDK
   * `codock.theme.get().mode` / `codock.widget.getSize().sizeClass` block templates).
   * Callers then emit a null-safe accessor instead.
   */
  isUnsupportedCodockStub(emitted: string): boolean {
    let s = emitted.trim();
    let changed = true;
    while (changed) {
      changed = false;
      if (s.startsWith('(') && s.endsWith(')')) {
        s = s.slice(1, -1).trim();
        changed = true;
      }
      if (s.startsWith('await ')) {
        s = s.slice(6).trim();
        changed = true;
      }
    }
    return /^_codockUnsupported\('(?:[^'\\]|\\.)*'\)$/.test(s);
  }

  emitBoolCondition(expr: Expr): string {
    if (isBooleanExpr(expr)) {
      return this.emitExpr(expr);
    }
    this.flags.usesIsTruthy = true;
    return `_isTruthy(${this.emitExpr(expr)})`;
  }

  emitStmts(stmts: Stmt[], indent: number): string {
    return stmts
      .map((s) => this.emitStmt(s, indent))
      .filter((s) => s.length > 0)
      .join('\n');
  }

  emitStmt(stmt: Stmt, indent: number): string {
    const pad = ' '.repeat(indent);
    switch (stmt.type) {
      case 'VarDecl': {
        const dartName = safeDartIdent(stmt.name);
        if (stmt.init) {
          return `${pad}dynamic ${dartName} = ${this.emitExpr(stmt.init)};`;
        }
        return `${pad}dynamic ${dartName};`;
      }
      case 'FuncDecl': {
        const dartName = safeDartIdent(stmt.name);
        const params = stmt.params.map((p) => `dynamic ${safeDartIdent(p)}`).join(', ');
        const needAsync = stmt.isAsync || containsAwaitInStmts(stmt.body);
        const ret = needAsync ? 'Future<dynamic>' : 'dynamic';
        const asyncKw = needAsync ? ' async' : '';
        const body = this.emitStmts(stmt.body, indent + 2);
        return `${pad}${ret} ${dartName}(${params})${asyncKw} {\n${body}\n${pad}}`;
      }
      case 'IfStmt': {
        const cond = this.emitBoolCondition(stmt.test);
        const cons = this.emitStmts(stmt.consequent, indent + 2);
        let out = `${pad}if (${cond}) {\n${cons}\n${pad}}`;
        if (stmt.alternate && stmt.alternate.length > 0) {
          if (stmt.alternate.length === 1 && stmt.alternate[0].type === 'IfStmt') {
            const elseIfStr = this.emitStmt(stmt.alternate[0], indent).trimStart();
            out += ` else ${elseIfStr}`;
          } else {
            const alt = this.emitStmts(stmt.alternate, indent + 2);
            out += ` else {\n${alt}\n${pad}}`;
          }
        }
        return out;
      }
      case 'ForStmt': {
        let initStr = '';
        if (stmt.init) {
          if ('type' in stmt.init && stmt.init.type === 'VarDecl') {
            const vName = safeDartIdent(stmt.init.name);
            const isIntInit =
              stmt.init.init &&
              stmt.init.init.type === 'Literal' &&
              typeof stmt.init.init.value === 'number' &&
              Number.isInteger(stmt.init.init.value);
            const initVal = stmt.init.init ? this.emitExpr(stmt.init.init) : '0';
            initStr = `${isIntInit ? 'var' : 'dynamic'} ${vName} = ${initVal}`;
          } else {
            initStr = this.emitExpr(stmt.init as Expr);
          }
        }
        const testStr = stmt.test ? this.emitBoolCondition(stmt.test) : '';
        const updateStr = stmt.update ? this.emitExpr(stmt.update) : '';
        const body = this.emitStmts(stmt.body, indent + 2);
        return `${pad}for (${initStr}; ${testStr}; ${updateStr}) {\n${body}\n${pad}}`;
      }
      case 'ForOfStmt': {
        const vName = safeDartIdent(stmt.varName);
        const iter = this.emitExpr(stmt.iterable);
        const body = this.emitStmts(stmt.body, indent + 2);
        return `${pad}for (final ${vName} in (${iter} as Iterable)) {\n${body}\n${pad}}`;
      }
      case 'WhileStmt': {
        const cond = this.emitBoolCondition(stmt.test);
        const body = this.emitStmts(stmt.body, indent + 2);
        return `${pad}while (${cond}) {\n${body}\n${pad}}`;
      }
      case 'DoWhileStmt': {
        const cond = this.emitBoolCondition(stmt.test);
        const body = this.emitStmts(stmt.body, indent + 2);
        return `${pad}do {\n${body}\n${pad}} while (${cond});`;
      }
      case 'TryStmt': {
        const tryBody = this.emitStmts(stmt.tryBody, indent + 2);
        const catchVar = safeDartIdent(stmt.catchParam || '_err');
        const catchBody = this.emitStmts(stmt.catchBody, indent + 2);
        let out = `${pad}try {\n${tryBody}\n${pad}} catch (${catchVar}) {\n${catchBody}\n${pad}}`;
        if (stmt.finallyBody) {
          const finBody = this.emitStmts(stmt.finallyBody, indent + 2);
          out += ` finally {\n${finBody}\n${pad}}`;
        }
        return out;
      }
      case 'SwitchStmt': {
        const disc = this.emitExpr(stmt.discriminant);
        const lines: string[] = [`${pad}switch (${disc}) {`];
        for (const c of stmt.cases) {
          const label = c.test ? `case ${this.emitExpr(c.test)}:` : 'default:';
          lines.push(`${pad}  ${label}`);
          if (c.body.length > 0) {
            lines.push(this.emitStmts(c.body, indent + 4));
          }
        }
        lines.push(`${pad}}`);
        return lines.join('\n');
      }
      case 'ReturnStmt':
        return stmt.argument
          ? `${pad}return ${this.emitExpr(stmt.argument)};`
          : `${pad}return;`;
      case 'BreakStmt':
        return `${pad}break;`;
      case 'ContinueStmt':
        return `${pad}continue;`;
      case 'BlockStmt':
        return `${pad}{\n${this.emitStmts(stmt.body, indent + 2)}\n${pad}}`;
      case 'ExprStmt':
        return `${pad}${this.emitExpr(stmt.expr)};`;
    }
  }

  emitExpr(expr: Expr): string {
    switch (expr.type) {
      case 'Literal': {
        if (expr.value === null) return 'null';
        if (typeof expr.value === 'boolean') return expr.value ? 'true' : 'false';
        if (typeof expr.value === 'number') {
          if (Number.isNaN(expr.value)) return 'double.nan';
          if (!Number.isFinite(expr.value)) return expr.value < 0 ? 'double.negativeInfinity' : 'double.infinity';
          return String(expr.value);
        }
        return `'${escapeDartStr(expr.value)}'`;
      }
      case 'Template': {
        this.flags.usesToText = true;
        const segments = expr.parts.map((p) => {
          if (p.type === 'text') return escapeDartStr(p.value);
          return `\${_toText(${this.emitExpr(p.expr)})}`;
        });
        return `'${segments.join('')}'`;
      }
      case 'RegexLiteral': {
        // R89 (CDK-R89-02): `/pattern/flags` → a Dart RegExp built by the `_codockRegExp` helper.
        this.flags.usesRegex = true;
        this.flags.usesToText = true;
        return `_codockRegExp('${escapeDartStr(expr.pattern)}', '${escapeDartStr(expr.flags)}')`;
      }
      case 'Identifier':
        if (isCodockNamespaceRoot(expr.name)) {
          return this.emitUnsupportedCodockExpr(expr.name);
        }
        return safeDartIdent(expr.name);
      case 'ArrayExpr':
        return `<dynamic>[${expr.elements.map((e) => this.emitExpr(e)).join(', ')}]`;
      case 'ObjectExpr': {
        const entries = expr.properties
          .map((p) => `'${escapeDartStr(p.key)}': ${this.emitExpr(p.value)}`)
          .join(', ');
        return `<String, dynamic>{${entries}}`;
      }
      case 'ArrowFunc': {
        const params = expr.params.map((p) => `dynamic ${safeDartIdent(p)}`).join(', ');
        if (Array.isArray(expr.body)) {
          const needAsync = expr.isAsync || containsAwaitInStmts(expr.body);
          const asyncKw = needAsync ? ' async' : '';
          return `(${params})${asyncKw} {\n${this.emitStmts(expr.body, 6)}\n    }`;
        }
        const needAsync = expr.isAsync || containsAwaitInExpr(expr.body);
        const asyncKw = needAsync ? ' async' : '';
        return `(${params})${asyncKw} => ${this.emitExpr(expr.body)}`;
      }
      case 'UnaryExpr': {
        if (expr.op === '!') {
          if (isBooleanExpr(expr.arg)) return `!(${this.emitExpr(expr.arg)})`;
          this.flags.usesIsTruthy = true;
          return `!_isTruthy(${this.emitExpr(expr.arg)})`;
        }
        if (expr.op === '-') return `(-${this.emitExpr(expr.arg)})`;
        if (expr.op === '+') {
          this.flags.usesToNum = true;
          return `_toNum(${this.emitExpr(expr.arg)})`;
        }
        if (expr.op === 'typeof') {
          this.flags.usesTypeof = true;
          return `_typeof(${this.emitExpr(expr.arg)})`;
        }
        return `${expr.op}(${this.emitExpr(expr.arg)})`;
      }
      case 'UpdateExpr': {
        const target = this.emitExpr(expr.arg);
        return expr.prefix ? `${expr.op}${target}` : `${target}${expr.op}`;
      }
      case 'BinaryExpr': {
        const l = this.emitExpr(expr.left);
        const r = this.emitExpr(expr.right);
        if (expr.op === '===') return `(${l} == ${r})`;
        if (expr.op === '!==') return `(${l} != ${r})`;
        if (expr.op === '+') {
          if (isNumericLiteral(expr.left) && isNumericLiteral(expr.right)) {
            return `(${l} + ${r})`;
          }
          this.flags.usesAdd = true;
          this.flags.usesToText = true;
          return `_add(${l}, ${r})`;
        }
        if (expr.op === '-' || expr.op === '*' || expr.op === '/' || expr.op === '%') {
          return `(${l} ${expr.op} ${r})`;
        }
        // CDK-R90-01: Dart has no relational operators on String — compare via _cmpStr (JS order).
        if (['>', '<', '>=', '<='].includes(expr.op) && (isStringExpr(expr.left) || isStringExpr(expr.right))) {
          this.flags.usesCmpStr = true;
          this.flags.usesToText = true;
          return `(_cmpStr(${l}, ${r}) ${expr.op} 0)`;
        }
        return `(${l} ${expr.op} ${r})`;
      }
      case 'LogicalExpr': {
        if (expr.op === '??') {
          return `(${this.emitExpr(expr.left)} ?? ${this.emitExpr(expr.right)})`;
        }
        return `(${this.emitBoolCondition(expr.left)} ${expr.op} ${this.emitBoolCondition(expr.right)})`;
      }
      case 'AssignExpr': {
        const l = this.emitExpr(expr.left);
        const r = this.emitExpr(expr.right);
        if (expr.op === '+=') {
          this.flags.usesAdd = true;
          this.flags.usesToText = true;
          return `${l} = _add(${l}, ${r})`;
        }
        if (expr.op === '||=') {
          this.flags.usesIsTruthy = true;
          if (expr.left.type === 'MemberExpr' && expr.left.computed && expr.left.indexExpr) {
            const obj = this.emitExpr(expr.left.object);
            const idx = this.emitExpr(expr.left.indexExpr);
            return `((dynamic _t, dynamic _k) => _isTruthy(_t[_k]) ? _t[_k] : (_t[_k] = ${r}))(${obj}, ${idx})`;
          }
          return `(_isTruthy(${l}) ? ${l} : (${l} = ${r}))`;
        }
        if (expr.op === '&&=') {
          this.flags.usesIsTruthy = true;
          if (expr.left.type === 'MemberExpr' && expr.left.computed && expr.left.indexExpr) {
            const obj = this.emitExpr(expr.left.object);
            const idx = this.emitExpr(expr.left.indexExpr);
            return `((dynamic _t, dynamic _k) => _isTruthy(_t[_k]) ? (_t[_k] = ${r}) : _t[_k])(${obj}, ${idx})`;
          }
          return `(_isTruthy(${l}) ? (${l} = ${r}) : ${l})`;
        }
        return `${l} ${expr.op} ${r}`;
      }
      case 'ConditionalExpr':
        return `(${this.emitBoolCondition(expr.test)} ? ${this.emitExpr(expr.consequent)} : ${this.emitExpr(expr.alternate)})`;
      case 'AwaitExpr':
        return `(await ${this.emitExpr(expr.arg)})`;
      case 'MemberExpr': {
        const mChain = getMemberChain(expr);
        if (
          mChain &&
          mChain[0] === 'codock' &&
          (mChain[1] === 'env' || mChain[1] === 'runtime') &&
          mChain.length === 3
        ) {
          if (mChain[2] === 'isBdm') return '_codockIsHost()';
          if (mChain[2] === 'isStandalone') return '(!_codockIsHost())';
          if (mChain[2] === 'mode') return "(_codockIsHost() ? 'bdm' : 'standalone')";
          if (mChain[2] === 'hostMode') return "(_codockIsHost() ? 'full' : 'standalone')";
          if (mChain[2] === 'track') return "'flutter'";
        }
        const memberPath = getStaticMemberPath(expr);
        const memberRoot = memberPath ? memberPath.split('.')[0] : null;
        if (isCodockNamespaceRoot(memberRoot)) {
          return this.emitUnsupportedCodockExpr(memberPath ?? memberRoot ?? 'codock');
        }
        if (expr.computed && expr.indexExpr) {
          const obj = this.emitExpr(expr.object);
          const idx = this.emitExpr(expr.indexExpr);
          if (expr.optional || this.isUnsupportedCodockStub(obj)) {
            return `((dynamic _o) => _o == null ? null : _o[${idx}])(${obj})`;
          }
          return `${obj}[${idx}]`;
        }
        const safeProp = DART_HARD_KEYWORDS.has(expr.property) ? `_v_${expr.property}` : expr.property;
        const objectDart = this.emitExpr(expr.object);
        if (expr.optional || this.isUnsupportedCodockStub(objectDart)) {
          return `((dynamic _o) => _o == null ? null : _o.${safeProp})(${objectDart})`;
        }
        return `${objectDart}.${safeProp}`;
      }
      case 'NewExpr': {
        const newChain = getMemberChain(expr.callee);
        if (newChain && newChain.length === 1 && newChain[0] === 'RegExp') {
          // R89 (CDK-R89-02): `new RegExp(pattern, flags)` → `_codockRegExp(pattern, flags)`.
          this.flags.usesRegex = true;
          this.flags.usesToText = true;
          const pat = expr.args[0] ? this.emitExpr(expr.args[0]) : "''";
          const fl = expr.args[1] ? this.emitExpr(expr.args[1]) : "''";
          return `_codockRegExp(${pat}, ${fl})`;
        }
        const args = expr.args.map((a) => this.emitExpr(a)).join(', ');
        return `${this.emitExpr(expr.callee)}(${args})`;
      }
      case 'CallExpr':
        return this.emitCallExpr(expr);
    }
  }

  private emitCallExpr(expr: Extract<Expr, { type: 'CallExpr' }>): string {
    const chain = getMemberChain(expr.callee);
    const args = expr.args;

    if (chain) {
      const joined = chain.join('.');

      // Built-in conversions
      if (joined === 'String') {
        this.flags.usesToText = true;
        return `_toText(${args[0] ? this.emitExpr(args[0]) : "''"})`;
      }
      if (joined === 'Number') {
        this.flags.usesToNum = true;
        return `_toNum(${args[0] ? this.emitExpr(args[0]) : '0'})`;
      }
      if (joined === 'Boolean') {
        this.flags.usesIsTruthy = true;
        return `_isTruthy(${args[0] ? this.emitExpr(args[0]) : 'false'})`;
      }
      if (joined === 'RegExp') {
        // R89 (CDK-R89-02): `RegExp(pattern, flags)` (without `new`).
        this.flags.usesRegex = true;
        this.flags.usesToText = true;
        const pat = args[0] ? this.emitExpr(args[0]) : "''";
        const fl = args[1] ? this.emitExpr(args[1]) : "''";
        return `_codockRegExp(${pat}, ${fl})`;
      }
      if (joined === 'parseInt') {
        this.flags.usesToText = true;
        if (args[1]) {
          this.flags.usesToNum = true;
          this.flags.usesToSafeInt = true;
          return `(int.tryParse(_toText(${this.emitExpr(args[0])}).trim(), radix: _toSafeInt(${this.emitExpr(args[1])}, 10, 2, 36)) ?? 0)`;
        }
        return `(int.tryParse(_toText(${args[0] ? this.emitExpr(args[0]) : "'0'"}).trim()) ?? 0)`;
      }
      if (joined === 'parseFloat') {
        this.flags.usesToText = true;
        return `(double.tryParse(_toText(${args[0] ? this.emitExpr(args[0]) : "'0'"}).trim()) ?? 0.0)`;
      }
      if (joined === 'console.log' || joined === 'console.warn' || joined === 'console.error') {
        this.flags.usesToText = true;
        if (args.length === 0) return `debugPrint('')`;
        if (args.length === 1) return `debugPrint(_toText(${this.emitExpr(args[0])}))`;
        const parts = args.map((a) => `_toText(${this.emitExpr(a)})`).join(" + ' ' + ");
        return `debugPrint(${parts})`;
      }

      // Math.*
      if (chain[0] === 'Math' && chain.length === 2) {
        const fn = chain[1];
        if (fn === 'floor' || fn === 'ceil' || fn === 'round') {
          this.flags.usesToNum = true;
          this.flags.usesSafeMathRound = true;
          return `_safeMathRound(${args[0] ? this.emitExpr(args[0]) : '0'}, '${fn}')`;
        }
        if (fn === 'abs') {
          this.flags.usesToNum = true;
          return `_toNum(${args[0] ? this.emitExpr(args[0]) : '0'}).abs()`;
        }
        if (fn === 'min' || fn === 'max') {
          this.flags.usesMath = true;
          this.flags.usesToNum = true;
          if (args.length === 0) {
            return fn === 'min' ? 'double.infinity' : 'double.negativeInfinity';
          }
          if (args.length === 1) {
            return `_toNum(${this.emitExpr(args[0])})`;
          }
          return args
            .slice(1)
            .reduce(
              (acc, cur) => `_math.${fn}(${acc}, _toNum(${this.emitExpr(cur)}))`,
              `_toNum(${this.emitExpr(args[0])})`,
            );
        }
        if (fn === 'random') {
          this.flags.usesMath = true;
          return `_math.Random().nextDouble()`;
        }
      }

      // JSON.stringify / JSON.parse
      // The Web-only `codock_net_json` block emits `JSON.stringify(await codock.net.fetchJson(...))`.
      // Map to dart:convert so the raw `JSON` identifier never leaks into Dart (F2, Track 32).
      if (chain[0] === 'JSON' && chain.length === 2) {
        if (chain[1] === 'stringify') {
          return `jsonEncode(${args[0] ? this.emitExpr(args[0]) : 'null'})`;
        }
        if (chain[1] === 'parse') {
          return `jsonDecode(${args[0] ? this.emitExpr(args[0]) : "''"})`;
        }
      }

      // Object.keys / Object.values / Object.entries
      if (chain[0] === 'Object' && chain.length === 2) {
        const fn = chain[1];
        const target = args[0] ? this.emitExpr(args[0]) : 'const <String, dynamic>{}';
        if (fn === 'keys') {
          return `((${target} is Map) ? (${target} as Map).keys.toList() : <dynamic>[])`;
        }
        if (fn === 'values') {
          return `((${target} is Map) ? (${target} as Map).values.toList() : <dynamic>[])`;
        }
        if (fn === 'entries') {
          return `((${target} is Map) ? (${target} as Map).entries.map((e) => <dynamic>[e.key, e.value]).toList() : <dynamic>[])`;
        }
      }

      // codock.ui.*
      if (chain[0] === 'codock' && chain[1] === 'ui' && chain.length === 3) {
        const m = chain[2];
        const idArg = args[0] ? this.emitExpr(args[0]) : "''";
        const valArg = args[1] ? this.emitExpr(args[1]) : "''";
        if (m === 'setText') {
          this.flags.usesSetText = true;
          this.flags.usesToText = true;
          return `_setText(${idArg}, ${valArg})`;
        }
        if (m === 'getText') {
          this.flags.usesGetText = true;
          return `_getText(${idArg})`;
        }
        if (m === 'setVisible') {
          this.flags.usesSetVisible = true;
          this.flags.usesIsTruthy = true;
          return `_setVisible(${idArg}, ${valArg})`;
        }
        if (m === 'setValue') {
          this.flags.usesSetValue = true;
          this.flags.usesToText = true;
          return `_setValue(${idArg}, ${valArg})`;
        }
        if (m === 'getValue') {
          this.flags.usesGetValue = true;
          return `_getValue(${idArg})`;
        }
        if (m === 'setProgress') {
          this.flags.usesSetProgress = true;
          this.flags.usesToNum = true;
          return `_setProgress(${idArg}, ${valArg})`;
        }
        if (m === 'setBg' || m === 'setImage' || m === 'setStyle') {
          this.flags.usesToText = true;
          const styleValArg = m === 'setStyle' && args[2] ? this.emitExpr(args[2]) : "''";
          const detailExpr =
            m === 'setStyle'
              ? `' ' + _toText(${valArg}) + '=' + _toText(${styleValArg})`
              : `' ' + _toText(${valArg})`;
          // CSS/DOM-based dynamic styling is safely reduced to diagnostic logging on dart_eval/flutter_eval.
          return `debugPrint('codock.ui.${m}: ' + _toText(${idArg}) + ${detailExpr})`;
        }
      }

      // codock.toast / codock.alert / codock.now / codock.delay
      if (joined === 'codock.toast') {
        this.flags.usesToast = true;
        this.flags.usesToText = true;
        const msg = args[0] ? this.emitExpr(args[0]) : "''";
        const lvl = args[1] ? this.emitExpr(args[1]) : "'info'";
        return `_bodockToast(${msg}, ${lvl})`;
      }
      if (joined === 'codock.alert') {
        this.flags.usesToast = true;
        this.flags.usesToText = true;
        const msg = args[0] ? this.emitExpr(args[0]) : "''";
        return `_bodockToast(${msg}, 'info')`;
      }
      if (joined === 'codock.now') {
        this.flags.usesNow = true;
        const fmt = args[0] ? this.emitExpr(args[0]) : "'datetime'";
        return `_codockNow(${fmt})`;
      }
      if (joined === 'codock.delay') {
        this.flags.usesToNum = true;
        this.flags.usesToSafeInt = true;
        const ms = args[0] ? this.emitExpr(args[0]) : '0';
        return `Future<void>.delayed(Duration(milliseconds: _toSafeInt(${ms}, 0, 0)))`;
      }

      // codock.kv.* / codock.storage.*
      if (chain[0] === 'codock' && (chain[1] === 'kv' || chain[1] === 'storage') && chain.length === 3) {
        this.flags.usesKv = true;
        this.flags.usesToText = true;
        const m = chain[2];
        const k = args[0] ? this.emitExpr(args[0]) : "''";
        if (m === 'set') {
          const v = args[1] ? this.emitExpr(args[1]) : "''";
          return `_bodockKvSet(${k}, ${v})`;
        }
        if (m === 'get') {
          return `_bodockKvGet(${k})`;
        }
        if (m === 'remove') {
          return `_bodockKvRemove(${k})`;
        }
      }

      // codock.neis.*
      if (chain[0] === 'codock' && chain[1] === 'neis' && chain.length === 3) {
        this.flags.usesNeis = true;
        const m = chain[2];
        const params = args[0] ? this.emitExpr(args[0]) : 'const <String, dynamic>{}';
        return `_bodockNeisCall('${escapeDartStr(m)}', ${params})`;
      }

      // codock.showUnsupportedPopup / codock.dual
      if (joined === 'codock.showUnsupportedPopup') {
        this.flags.usesUnsupportedPopup = true;
        this.flags.usesToText = true;
        const feature = args[0] ? `_toText(${this.emitExpr(args[0])})` : 'null';
        return `_codockShowUnsupportedPopup(${feature})`;
      }
      if (joined === 'codock.dual') {
        this.flags.usesDual = true;
        this.flags.usesUnsupportedPopup = true;
        this.flags.usesToText = true;
        const objArg = args[0];
        if (objArg && objArg.type === 'ObjectExpr') {
          const bdmProp = objArg.properties.find((prop) => prop.key === 'bdm');
          const standaloneProp = objArg.properties.find((prop) => prop.key === 'standalone');
          const featureProp = objArg.properties.find((prop) => prop.key === 'feature');
          const bdmExpr = bdmProp ? this.emitExpr(bdmProp.value) : '() async => null';
          const isUnsupported =
            standaloneProp &&
            standaloneProp.value.type === 'Literal' &&
            standaloneProp.value.value === 'unsupported';
          const standaloneExpr = isUnsupported
            ? 'null'
            : standaloneProp
              ? this.emitExpr(standaloneProp.value)
              : 'null';
          const featureExpr = featureProp ? `_toText(${this.emitExpr(featureProp.value)})` : 'null';
          return `_codockDual(bdm: ${bdmExpr}, standalone: ${standaloneExpr}, feature: ${featureExpr})`;
        }
        return `_codockDual(bdm: () async => null, standalone: null, feature: null)`;
      }

      // codock.school.* / codock.timetable.* / codock.cloud.* / codock.tbp.*
      if (
        chain[0] === 'codock' &&
        (chain[1] === 'school' || chain[1] === 'timetable' || chain[1] === 'cloud' || chain[1] === 'tbp') &&
        chain.length === 3
      ) {
        this.flags.usesHostCall = true;
        const ns = chain[1];
        const m = chain[2];
        const params = args[0] ? this.emitExpr(args[0]) : 'const <String, dynamic>{}';
        return `_bodockHostCall('${escapeDartStr(ns)}.${escapeDartStr(m)}', ${params})`;
      }

      // codock.sysApi.*
      if (chain[0] === 'codock' && chain[1] === 'sysApi' && chain.length === 3) {
        this.flags.usesSysApi = true;
        const m = chain[2];
        if (m === 'call' && args.length >= 2) {
          this.flags.usesToText = true;
          const payload = args[2] ? this.emitExpr(args[2]) : 'const <String, dynamic>{}';
          if (
            args[0].type === 'Literal' &&
            typeof args[0].value === 'string' &&
            args[1].type === 'Literal' &&
            typeof args[1].value === 'string'
          ) {
            const channel = `${args[0].value}.${args[1].value}`;
            return `_bodockSysApiDirectCall('${escapeDartStr(channel)}', ${payload})`;
          }
          const sysModId = this.emitExpr(args[0]);
          const action = this.emitExpr(args[1]);
          return `_bodockSysApiDirectCall(_toText(${sysModId}) + '.' + _toText(${action}), ${payload})`;
        }
        const params = args[0] ? this.emitExpr(args[0]) : 'const <String, dynamic>{}';
        return `_bodockSysApiCall('${escapeDartStr(m)}', ${params})`;
      }

      // codock.module.open / codock.event.emit
      if (joined === 'codock.module.open') {
        this.flags.usesBodockSyncDirect = true;
        this.flags.usesToText = true;
        const id = args[0] ? this.emitExpr(args[0]) : "''";
        return `_bodockSync('module.open', <String, dynamic>{'moduleId': _toText(${id})})`;
      }
      if (joined === 'codock.event.emit') {
        this.flags.usesBodockSyncDirect = true;
        this.flags.usesToText = true;
        const topic = args[0] ? this.emitExpr(args[0]) : "''";
        const payload = args[1] ? this.emitExpr(args[1]) : "''";
        return `_bodockSync('event.emit', <String, dynamic>{'event': _toText(${topic}), 'payload': _toText(${payload})})`;
      }
      if (joined === 'codock.os.clipboardSet' || joined === 'codock.clipboard.write') {
        this.flags.usesBodockSyncDirect = true;
        this.flags.usesToText = true;
        const text = args[0] ? this.emitExpr(args[0]) : "''";
        return `_bodockSync('clipboard.write', <String, dynamic>{'text': _toText(${text})})`;
      }
      if (joined === 'setInterval') {
        const cb = extractCallbackBody(args[0]);
        if (cb) {
          this.flags.usesAsyncTimer = true;
          this.flags.usesToNum = true;
          const msCode = args[1] ? this.emitExpr(args[1]) : '1000';
          const body = this.emitStmts(cb.body, 6);
          const asyncKw = cb.isAsync ? ' async' : '';
          return `_startInterval(${msCode}, (_)${asyncKw} {\n${body}\n    })`;
        }
      }
      // CDK-R99-01 (Track 79): `clearInterval(handle)` previously leaked into Dart verbatim
      // (`Undefined name 'clearInterval'` → flutter analyze / EVC export failed). Map it to the
      // `_clearInterval` helper that cancels the stored Timer and drops it from `_timers`.
      if (joined === 'clearInterval') {
        this.flags.usesAsyncTimer = true;
        const target = args[0] ? this.emitExpr(args[0]) : 'null';
        return `_clearInterval(${target})`;
      }
    }

    // F2 (Track 32 / Round 83): Web/Electron-only or otherwise unmapped codock API.
    // Never emit the raw `codock` identifier into Dart — dart_eval / flutter analyze
    // would fail with "Undefined name 'codock'". Export is also blocked earlier by
    // getFlutterExportCompatibility (sdk/bdm-manifest.ts).
    const calleePath = getStaticMemberPath(expr.callee);
    const calleeRoot = calleePath ? calleePath.split('.')[0] : null;
    if (isCodockNamespaceRoot(calleeRoot)) {
      return this.emitUnsupportedCodockExpr(calleePath ?? calleeRoot ?? 'codock');
    }

    // Method calls on expressions: `.push(...)`, `.pop()`, `.includes(...)`, etc.
    if (expr.callee.type === 'MemberExpr' && !expr.callee.computed) {
      const obj = this.emitExpr(expr.callee.object);
      const prop = expr.callee.property;
      const emittedArgs = args.map((a) => this.emitExpr(a));
      const wrapOpt = (callWithTarget: (t: string) => string): string =>
        expr.callee.type === 'MemberExpr' && expr.callee.optional
          ? `((dynamic _o) => _o == null ? null : ${callWithTarget('_o')})(${obj})`
          : callWithTarget(obj);

      const safeProp = DART_HARD_KEYWORDS.has(prop) ? `_v_${prop}` : prop;
      if (expr.optional) {
        return wrapOpt((t) => `((dynamic _fn) => _fn == null ? null : _fn(${emittedArgs.join(', ')}))(${t}.${safeProp})`);
      }
      // CDK-R90-01 (Track 51): Blockly's `lists_sort` block compiles to `list.slice().sort(compare)`.
      // Dart has no Array.slice() and List.sort() returns void (JS sort returns the array), so the
      // whole `X.slice().sort(cmp)` pair maps to a stable copy-sort helper that leaves X untouched
      // and returns the sorted copy — exactly the JS `slice().sort()` contract.
      if (
        prop === 'sort' &&
        args.length === 1 &&
        expr.callee.object.type === 'CallExpr' &&
        expr.callee.object.callee.type === 'MemberExpr' &&
        !expr.callee.object.callee.computed &&
        expr.callee.object.callee.property === 'slice' &&
        expr.callee.object.args.length === 0
      ) {
        this.flags.usesSortList = true;
        this.flags.usesToNum = true;
        const baseObj = this.emitExpr(expr.callee.object.callee.object);
        const baseOpt = Boolean(expr.callee.object.callee.optional);
        const sorted = `_sortList(${baseObj}, ${emittedArgs[0]})`;
        return baseOpt ? `((dynamic _o) => _o == null ? null : _sortList(_o, ${emittedArgs[0]}))(${baseObj})` : (expr.optional ? `((dynamic _o) => _o == null ? null : _sortList(_o, ${emittedArgs[0]}))(${sorted})` : sorted);
      }
      // CDK-R89-01 × CDK-R90-01 merge (Track 55): Track 51's zero-arg `X.slice()` → `.toList()`
      // shortcut is intentionally NOT emitted — on a String receiver `.toList()` does not exist
      // (CDK-R90-01 only ever needed it as the source copy for `X.slice().sort(cmp)`, which is
      // handled by the `_sortList` branch above). R89's `_slice(X)` covers zero-arg slice for both
      // String (substring(0, len)) and List (sublist(0, len) = fresh copy) with JS semantics,
      // so CDK-R89-01 stays authoritative for every `.slice(...)` form.
      if (prop === 'push') {
        if (emittedArgs.length === 1) return wrapOpt((t) => `${t}.add(${emittedArgs[0]})`);
        return wrapOpt((t) => `${t}.addAll(<dynamic>[${emittedArgs.join(', ')}])`);
      }
      // R89 (CDK-R89-01): JS `String/Array.prototype.slice` and `Number.prototype.toFixed` have no
      // Dart counterpart, so the verbatim call failed `flutter analyze` on statically typed
      // receivers (e.g. `String v` → "The method 'slice' isn't defined for the type 'String'") and
      // threw NoSuchMethodError on `dynamic` receivers. Route both through JS-compatible helpers.
      if (prop === 'slice') {
        this.flags.usesSlice = true;
        this.flags.usesToNum = true;
        this.flags.usesToSafeInt = true;
        return wrapOpt((t) => `_slice(${t}${emittedArgs.length > 0 ? `, ${emittedArgs.join(', ')}` : ''})`);
      }
      if (prop === 'toFixed') {
        this.flags.usesToFixed = true;
        this.flags.usesToNum = true;
        this.flags.usesToSafeInt = true;
        return wrapOpt((t) => `_toFixed(${t}${emittedArgs.length > 0 ? `, ${emittedArgs[0]}` : ''})`);
      }
      // R89 (CDK-R89-02): JS `RegExp.prototype.test` → Dart `hasMatch` (via `_regexTest`).
      if (prop === 'test') {
        this.flags.usesRegexTest = true;
        this.flags.usesToText = true;
        this.flags.usesIsTruthy = true;
        return wrapOpt((t) => `_regexTest(${t}, ${emittedArgs[0] ?? "''"})`);
      }
      if (prop === 'pop') return wrapOpt((t) => `${t}.removeLast()`);
      // Round 94 (CDK-R94-02): Blockly compiles list REMOVE / GET_REMOVE / INSERT to JS
      // `splice` / `shift` / `unshift`, which Dart List does not have (`NoSuchMethodError` on a
      // dynamic receiver at runtime, while the Web export works). Route them through JS-compatible
      // helpers so both exports answer identically.
      if (prop === 'splice') {
        this.flags.usesSplice = true;
        this.flags.usesToNum = true;
        const from = emittedArgs[0] ?? '0';
        const del = emittedArgs[1] ?? 'null';
        const extras = emittedArgs.slice(2);
        const items = extras.length > 0 ? `<dynamic>[${extras.join(', ')}]` : 'const <dynamic>[]';
        return wrapOpt((t) => `_splice(${t}, ${from}, ${del}, ${items})`);
      }
      if (prop === 'shift') {
        this.flags.usesShift = true;
        return wrapOpt((t) => `_shift(${t})`);
      }
      if (prop === 'unshift') {
        this.flags.usesUnshift = true;
        const items = emittedArgs.length > 0 ? `<dynamic>[${emittedArgs.join(', ')}]` : 'const <dynamic>[]';
        return wrapOpt((t) => `_unshift(${t}, ${items})`);
      }
      if (prop === 'includes') return wrapOpt((t) => `${t}.contains(${emittedArgs[0] ?? 'null'})`);
      if (prop === 'join') return wrapOpt((t) => `${t}.join(${emittedArgs[0] ?? "','"})`);
      return wrapOpt((t) => `${t}.${safeProp}(${emittedArgs.join(', ')})`);
    }

    const calleeDart = this.emitExpr(expr.callee);
    const argsDart = args.map((a) => this.emitExpr(a)).join(', ');
    if (expr.optional) {
      return `((dynamic _o) => _o == null ? null : _o(${argsDart}))(${calleeDart})`;
    }
    return `${calleeDart}(${argsDart})`;
  }
}

/* ============================================================================
 * 4. Top-Level Program Compiler
 * ========================================================================== */

interface ClickHandlerEntry {
  compId: string;
  body: Stmt[];
  isAsync: boolean;
}

interface ChangeHandlerEntry {
  compId: string;
  paramName: string | null;
  body: Stmt[];
  isAsync: boolean;
}

interface StartBlockEntry {
  body: Stmt[];
  isAsync: boolean;
}

interface IntervalEntry {
  ms: Expr;
  body: Stmt[];
  isAsync: boolean;
}

/**
 * R88 (CDK-R88-01/02): merges the bodies of every handler that shares one generated Dart method.
 *
 * - A single entry is emitted exactly as before (indent 4, no extra block) so existing generated-Dart
 *   snapshots stay byte-identical.
 * - Two or more entries are each emitted inside their own Dart block scope (`{ … }`). Before this,
 *   two click/change/start handlers on the same component that both declared a local with the same
 *   name (`const x = …`) produced two `dynamic x = …;` lines in one block → `duplicate_definition`
 *   (the exported Flutter app failed `flutter analyze` / compile).
 * - A change handler whose parameter name differs from the shared method parameter gets a
 *   `final dynamic <own> = <shared>;` alias, so its body no longer references an undeclared
 *   identifier (`onChange('id', (v) => …)` + `onChange('id', (val) => …)` → `Undefined name 'val'`).
 */
function emitMergedHandlerBodies(
  emitter: DartEmitter,
  entries: Array<{ body: Stmt[]; paramName?: string | null }>,
  sharedParam: string | null,
): string {
  if (entries.length === 1) {
    return emitter.emitStmts(entries[0].body, 4);
  }
  return entries
    .map((entry) => {
      const ownParam = entry.paramName ? safeDartIdent(entry.paramName) : null;
      const alias =
        sharedParam && ownParam && ownParam !== sharedParam
          ? `      final dynamic ${ownParam} = ${sharedParam};\n`
          : '';
      const body = emitter.emitStmts(entry.body, 6);
      if (!alias && !body) return '';
      return `    {\n${alias}${body}\n    }`;
    })
    .filter(Boolean)
    .join('\n');
}

function extractCallbackBody(fnExpr: Expr | undefined, returnExpr = false): {
  params: string[];
  body: Stmt[];
  isAsync: boolean;
} | null {
  if (!fnExpr || fnExpr.type !== 'ArrowFunc') return null;
  const body = Array.isArray(fnExpr.body)
    ? fnExpr.body
    : returnExpr
      ? [{ type: 'ReturnStmt' as const, argument: fnExpr.body }]
      : [{ type: 'ExprStmt' as const, expr: fnExpr.body }];
  const hasAwait = containsAwaitInStmts(body);
  return {
    params: fnExpr.params,
    body,
    isAsync: fnExpr.isAsync || hasAwait,
  };
}

export function compileTsToFlutterDart(tsCode: string, uiSeed?: FlutterLogicUiSeed): CompiledFlutterLogic {
  const trimmed = (tsCode || '').trim();
  const emitter = new DartEmitter();

  const stateVars: Array<{ name: string; init: Expr | null }> = [];
  const helperFuncs: Array<{ name: string; params: string[]; isAsync: boolean; body: Stmt[] }> = [];
  const clickHandlers: ClickHandlerEntry[] = [];
  const changeHandlers: ChangeHandlerEntry[] = [];
  const startBlocks: StartBlockEntry[] = [];
  const intervals: IntervalEntry[] = [];
  let wrapperIsAsync = false;

  if (trimmed.length > 0) {
    const tokens = tokenize(trimmed);
    const parser = new Parser(tokens);
    let program = parser.parseProgram();

    // Round 94 (CDK-R94-03): a program with a top-level `await` (e.g. the `codock_bodock_kv_set`
    // block emits `await codock.kv.set(…)` inside a click handler) is wrapped by the Studio as
    // `(async (): Promise<void> => { … })();`. That IIFE *is* the top level, but treating it as a
    // single start block hid every nested `codock.ui.onClick/onChange` registration from the
    // handler scanner, so the exported Flutter app rendered yet no button or input reacted.
    // Unwrap a lone top-level async IIFE back into its body before scanning.
    if (program.length === 1 && program[0].type === 'ExprStmt') {
      const onlyExpr = program[0].expr;
      if (
        onlyExpr.type === 'CallExpr' &&
        onlyExpr.callee.type === 'ArrowFunc' &&
        onlyExpr.args.length === 0 &&
        onlyExpr.callee.params.length === 0 &&
        Array.isArray(onlyExpr.callee.body)
      ) {
        // Keep the wrapper's async-ness so the merged `_onStart` stays `Future<void> … async` for
        // programs that relied on it (R88 CDK-R88-03c expects exactly that shape).
        wrapperIsAsync = onlyExpr.callee.isAsync || containsAwaitInStmts(onlyExpr.callee.body);
        program = onlyExpr.callee.body;
      }
    }

    for (const stmt of program) {
      if (stmt.type === 'VarDecl') {
        if (stmt.init && stmt.init.type === 'ArrowFunc') {
          const cb = extractCallbackBody(stmt.init, true)!;
          helperFuncs.push({
            name: stmt.name,
            params: cb.params,
            isAsync: cb.isAsync,
            body: cb.body,
          });
        } else {
          stateVars.push({ name: stmt.name, init: stmt.init });
        }
        continue;
      }

      if (stmt.type === 'FuncDecl') {
        helperFuncs.push({
          name: stmt.name,
          params: stmt.params,
          isAsync: stmt.isAsync || containsAwaitInStmts(stmt.body),
          body: stmt.body,
        });
        continue;
      }

      if (stmt.type === 'ExprStmt' && stmt.expr.type === 'CallExpr') {
        const call = stmt.expr;
        const chain = getMemberChain(call.callee);

        // codock.ui.onClick('id', () => { ... }) or legacy codock.onClick('id', () => { ... })
        if (chain && (chain.join('.') === 'codock.ui.onClick' || chain.join('.') === 'codock.onClick')) {
          const idArg = call.args[0];
          const compId = idArg && idArg.type === 'Literal' ? String(idArg.value ?? '') : '';
          const cb = extractCallbackBody(call.args[1]);
          if (compId && cb) {
            clickHandlers.push({ compId, body: cb.body, isAsync: cb.isAsync });
            continue;
          }
        }

        // codock.ui.onChange('id', (val) => { ... }) or legacy codock.onChange('id', (val) => { ... })
        if (chain && (chain.join('.') === 'codock.ui.onChange' || chain.join('.') === 'codock.onChange')) {
          const idArg = call.args[0];
          const compId = idArg && idArg.type === 'Literal' ? String(idArg.value ?? '') : '';
          const cb = extractCallbackBody(call.args[1]);
          if (compId && cb) {
            changeHandlers.push({
              compId,
              paramName: cb.params[0] || null,
              body: cb.body,
              isAsync: cb.isAsync,
            });
            continue;
          }
        }

        // codock.onStart(() => { ... }) or codock.ui.onStart(() => { ... })
        if (
          chain &&
          (chain.join('.') === 'codock.onStart' || chain.join('.') === 'codock.ui.onStart')
        ) {
          const cb = extractCallbackBody(call.args[0]);
          if (cb) {
            // R88 (CDK-R88-03): an empty start callback is a no-op. Before, it fell through to the
            // generic top-level statement path and emitted `_codockUnsupported('codock.onStart')`
            // (a false "web/Electron-only API" debug log on every app start).
            if (cb.body.length > 0) {
              startBlocks.push({ body: cb.body, isAsync: cb.isAsync });
            }
            continue;
          }
        }

        // setInterval(() => { ... }, ms)
        if (chain && chain.join('.') === 'setInterval') {
          const cb = extractCallbackBody(call.args[0]);
          const msExpr = call.args[1] || { type: 'Literal' as const, value: 1000 };
          if (cb) {
            intervals.push({ ms: msExpr, body: cb.body, isAsync: cb.isAsync });
            continue;
          }
        }

        // Blockly on_start IIFE: (async () => { ... })()
        if (call.callee.type === 'ArrowFunc') {
          const cb = extractCallbackBody(call.callee);
          if (cb) {
            // R88 (CDK-R88-03): an empty Blockly `when start` block (`(async () => { })();`) is a
            // no-op — it no longer emits an empty `() async { }();` closure inside `_onStart()`.
            if (cb.body.length > 0) {
              startBlocks.push({ body: cb.body, isAsync: cb.isAsync });
            }
            continue;
          }
        }
      }

      // Any other top-level executable statement runs on start
      startBlocks.push({
        body: [stmt],
        isAsync: wrapperIsAsync || containsAwaitInStmts([stmt]),
      });
    }
  }

  const hasRealHandlers =
    clickHandlers.length > 0 ||
    changeHandlers.length > 0 ||
    startBlocks.length > 0 ||
    intervals.length > 0;
  const hasLogic = hasRealHandlers || stateVars.length > 0 || helperFuncs.length > 0;

  // 1) Emit state variable declarations
  const stateVarLines = stateVars.map((v) => {
    const dartName = safeDartIdent(v.name);
    if (v.init) {
      return `  dynamic ${dartName} = ${emitter.emitExpr(v.init)};`;
    }
    return `  dynamic ${dartName};`;
  });

  // 2) Emit user helper functions
  const userFuncBlocks = helperFuncs.map((fn) => {
    const dartName = safeDartIdent(fn.name);
    const params = fn.params.map((p) => `dynamic ${safeDartIdent(p)}`).join(', ');
    const ret = fn.isAsync ? 'Future<dynamic>' : 'dynamic';
    const asyncKw = fn.isAsync ? ' async' : '';
    const body = emitter.emitStmts(fn.body, 4);
    return `  ${ret} ${dartName}(${params})${asyncKw} {\n${body}\n  }`;
  });

  // 3) Group click handlers by compId
  const clickGroups = new Map<string, ClickHandlerEntry[]>();
  for (const h of clickHandlers) {
    const list = clickGroups.get(h.compId) || [];
    list.push(h);
    clickGroups.set(h.compId, list);
  }

  const clickMethodBlocks: string[] = [];
  const clickCases: string[] = [];
  const usedClickMethods = new Set<string>();
  for (const [compId, entries] of clickGroups.entries()) {
    // R86 (Track 27 F8): name the handler after its compId only. The old global ordinal suffix
    // (`_onClick_btn_add_5`) renumbered every later handler whenever an unrelated handler was
    // added; a numeric suffix is now reserved for real sanitized-name collisions (`btn-add` vs `btn_add`).
    const baseName = `_onClick_${safeMethodSuffix(compId)}`;
    let methodName = baseName;
    let dedup = 2;
    while (usedClickMethods.has(methodName)) {
      methodName = `${baseName}_${dedup++}`;
    }
    usedClickMethods.add(methodName);
    const anyAsync = entries.some((e) => e.isAsync);
    // R88 (CDK-R88-02): multiple click handlers on one component are block-scoped separately.
    const mergedBody = emitMergedHandlerBodies(emitter, entries, null);
    const ret = anyAsync ? 'Future<void>' : 'void';
    const asyncKw = anyAsync ? ' async' : '';
    clickMethodBlocks.push(`  ${ret} ${methodName}()${asyncKw} {\n${mergedBody}\n  }`);
    clickCases.push(`      case '${escapeDartStr(compId)}':\n        ${methodName}();\n        break;`);
  }

  // 4) Group change handlers by compId
  const changeGroups = new Map<string, ChangeHandlerEntry[]>();
  for (const h of changeHandlers) {
    const list = changeGroups.get(h.compId) || [];
    list.push(h);
    changeGroups.set(h.compId, list);
  }

  const changeMethodBlocks: string[] = [];
  const changeCases: string[] = [];
  const usedChangeMethods = new Set<string>();
  for (const [compId, entries] of changeGroups.entries()) {
    // R86 (Track 27 F8): same compId-only naming as click handlers — ordinal suffix only on collision.
    const baseName = `_onChange_${safeMethodSuffix(compId)}`;
    let methodName = baseName;
    let dedup = 2;
    while (usedChangeMethods.has(methodName)) {
      methodName = `${baseName}_${dedup++}`;
    }
    usedChangeMethods.add(methodName);
    const anyAsync = entries.some((e) => e.isAsync);
    const paramName = entries.find((e) => e.paramName)?.paramName;
    const dartParam = paramName ? safeDartIdent(paramName) : '_value';
    // R88 (CDK-R88-01/02): multiple change handlers on one component are block-scoped separately and
    // any handler that named its parameter differently gets `final dynamic <own> = <shared>;`.
    const mergedBody = emitMergedHandlerBodies(emitter, entries, paramName ? dartParam : null);
    const ret = anyAsync ? 'Future<void>' : 'void';
    const asyncKw = anyAsync ? ' async' : '';
    changeMethodBlocks.push(
      `  ${ret} ${methodName}(String ${dartParam})${asyncKw} {\n${mergedBody}\n  }`
    );
    changeCases.push(
      `      case '${escapeDartStr(compId)}':\n        ${methodName}(value);\n        break;`
    );
  }

  // 5) Emit onStart & intervals
  let onStartMethod = '';
  if (startBlocks.length > 0) {
    const anyAsync = startBlocks.some((b) => b.isAsync);
    // R88 (CDK-R88-02): multiple start blocks are block-scoped separately so identical local names
    // (`const t = …` in two `when start` blocks) no longer collide as `duplicate_definition`.
    const mergedBody = emitMergedHandlerBodies(emitter, startBlocks, null);
    const ret = anyAsync ? 'Future<void>' : 'void';
    const asyncKw = anyAsync ? ' async' : '';
    onStartMethod = `  ${ret} _onStart()${asyncKw} {\n${mergedBody}\n  }`;
  }

  const intervalInits: string[] = [];
  if (intervals.length > 0) {
    emitter.flags.usesAsyncTimer = true;
    emitter.flags.usesToNum = true;
    emitter.flags.usesToSafeInt = true;
    intervals.forEach((iv, idx) => {
      const msCode = emitter.emitExpr(iv.ms);
      const body = emitter.emitStmts(iv.body, 6);
      const asyncKw = iv.isAsync ? ' async' : '';
      intervalInits.push(
        `    _startInterval(${msCode}, (_)${asyncKw} {\n` +
          `${body}\n` +
          `    });`
      );
      void idx;
    });
  }

  // Fallback when no real handlers exist: keep safe toast + stateText feedback
  if (!hasRealHandlers) {
    emitter.flags.usesToast = true;
    emitter.flags.usesToText = true;
    emitter.flags.usesSetText = true;
  }

  // 6) Assemble _handleAction & _handleChange
  const handleActionDart = hasRealHandlers
    ? clickCases.length > 0
      ? `  void _handleAction(String componentId) {\n    switch (componentId) {\n${clickCases.join('\n')}\n      default:\n        break;\n    }\n  }`
      : `  void _handleAction(String componentId) {\n    // No click handler bound for componentId\n  }`
    : `  void _handleAction(String componentId) {\n` +
      `    _bodockToast('Action triggered: ' + componentId, 'info');\n` +
      `    _setText(componentId, 'Triggered: ' + componentId);\n` +
      `  }`;

  // CDK-R91-02 (Track 56): Track 52 p16 showed `setState() called after dispose()` when a callback
  // fires after the State is unmounted. Every helper that calls setState already returns early on
  // `!mounted`; `_handleChange` was the one remaining unguarded setState, so a widget callback
  // captured before unmount crashed when invoked afterwards. Keep the exact R90 body apart from the
  // one guard line.
  const handleChangeDart =
    changeCases.length > 0
      ? `  void _handleChange(String componentId, String value) {\n` +
        `    if (!mounted) return;\n` +
        `    setState(() {\n` +
        `      _inputValues[componentId] = value;\n` +
        `      if (value == 'true' || value == 'false') {\n` +
        `        _switchValues[componentId] = value == 'true';\n` +
        `      }\n` +
        `    });\n` +
        `    switch (componentId) {\n${changeCases.join('\n')}\n      default:\n        break;\n    }\n` +
        `  }`
      : `  void _handleChange(String componentId, String value) {\n` +
        `    if (!mounted) return;\n` +
        `    setState(() {\n` +
        `      _inputValues[componentId] = value;\n` +
        `      if (value == 'true' || value == 'false') {\n` +
        `        _switchValues[componentId] = value == 'true';\n` +
        `      }\n` +
        `    });\n` +
        `  }`;

  // 7) Assemble state fields
  // CDK-R88b-02/03 (Track 48): _progressValues is read by the CodockProgress widget rendered from
  // the UI JSON (even when the TS never calls setProgress), and _textControllers keeps a
  // TextEditingController per CodockInput so typed text survives widget unmount (tab switch) and
  // codock.ui.setValue() is reflected in the field. Both are declared unconditionally so the
  // generated Dart compiles for every project.
  // CDK-R93-01: seed _inputValues with form initial values (input/textarea defaultValue, select
  // first option) so the first build's TextField/select widgets and _getValue match the Web
  // runtime's DOM values. Apps without any non-empty form initial keep the exact `= {};` line.
  const formInitial = uiSeed?.formInitial ?? {};
  const formInitialKeys = Object.keys(formInitial)
    .filter((k) => typeof formInitial[k] === 'string' && formInitial[k] !== '')
    .sort();
  const inputValuesField = formInitialKeys.length > 0
    ? `  final Map<String, String> _inputValues = <String, String>{${formInitialKeys
        .map((k) => `'${escapeDartStr(k)}': '${escapeDartStr(formInitial[k])}'`)
        .join(', ')}};`
    : '  final Map<String, String> _inputValues = {};';
  const stateFieldLines: string[] = [
    '  final Map<String, String> _stateText = {};',
    inputValuesField,
    '  final Map<String, bool> _switchValues = {};',
    '  final Map<String, bool> _visibleMap = {};',
    '  final Map<String, double> _progressValues = {};',
    '  final Map<String, TextEditingController> _textControllers = {};',
  ];
  if (emitter.flags.usesKv) {
    stateFieldLines.push('  final Map<String, String> _localKv = {};');
  }
  if (emitter.flags.usesAsyncTimer) {
    stateFieldLines.push('  final List<Timer> _timers = [];');
  }
  if (stateVarLines.length > 0) {
    stateFieldLines.push(...stateVarLines);
  }

  // 8) Assemble lifecycle methods (initState / dispose)
  const lifecycleParts: string[] = [];
  if (startBlocks.length > 0 || intervalInits.length > 0) {
    const initLines: string[] = ['    super.initState();'];
    if (startBlocks.length > 0) {
      initLines.push('    Future.delayed(Duration.zero, () {');
      initLines.push('      if (mounted) _onStart();');
      initLines.push('    });');
    }
    if (intervalInits.length > 0) {
      initLines.push(...intervalInits);
    }
    lifecycleParts.push(`  @override\n  void initState() {\n${initLines.join('\n')}\n  }`);
  }
  // CDK-R91-01 (Track 56): `_textControllers` is declared unconditionally (CDK-R88b-02) but dispose()
  // only cancelled `_timers` and existed only when a timer was used — every TextEditingController
  // created by `_textControllerFor` leaked when the State was unmounted. dispose() is now always
  // emitted: timers are cancelled first (so no pending tick can touch a disposed controller), then
  // every controller is disposed and the map cleared. Without timers the timer lines stay absent.
  const disposeLines: string[] = ['  @override', '  void dispose() {'];
  if (emitter.flags.usesAsyncTimer) {
    disposeLines.push(
      '    for (final t in _timers) {',
      '      t.cancel();',
      '    }',
      '    _timers.clear();'
    );
  }
  disposeLines.push(
    '    for (final tc in _textControllers.values) {',
    '      tc.dispose();',
    '    }',
    '    _textControllers.clear();',
    '    super.dispose();',
    '  }'
  );
  lifecycleParts.push(disposeLines.join('\n'));

  // 9) Assemble helper methods (only emit what is referenced so `flutter analyze` stays clean)
  const helpers: string[] = [];
  helpers.push('  bool _isVisible(String id) => _visibleMap[id] ?? true;');
  helpers.push(
    `  TextEditingController _textControllerFor(String id) {\n` +
      `    final existing = _textControllers[id];\n` +
      `    if (existing != null) return existing;\n` +
      `    final created = TextEditingController(text: _inputValues[id] ?? '');\n` +
      `    _textControllers[id] = created;\n` +
      `    return created;\n` +
      `  }`
  );

  if (emitter.flags.usesAsyncTimer) {
    emitter.flags.usesToNum = true;
    emitter.flags.usesToSafeInt = true;
    // CDK-R91-02 (Track 56): an async continuation (e.g. `await codock.delay(...)`) can reach
    // setInterval after the State was disposed. The periodic timer is now cancelled immediately
    // instead of being registered post-dispose, so no tick can fire on an unmounted State.
    helpers.push(
      `  Timer _startInterval(dynamic ms, void Function(Timer) cb) {\n` +
        `    final t = Timer.periodic(Duration(milliseconds: _toSafeInt(ms, 1000, 16)), (timer) {\n` +
        `      if (!mounted) {\n` +
        `        timer.cancel();\n` +
        `        return;\n` +
        `      }\n` +
        `      cb(timer);\n` +
        `    });\n` +
        `    if (!mounted) {\n` +
        `      t.cancel();\n` +
        `      return t;\n` +
        `    }\n` +
        `    _timers.add(t);\n` +
        `    return t;\n` +
        `  }`
    );
    // CDK-R99-01 (Track 79): cancels a Timer handle produced by `_startInterval` and removes it
    // from `_timers`. Null / non-Timer handles are a no-op so an idle `clearInterval(timerId)` is safe.
    helpers.push(
      `  void _clearInterval(dynamic t) {\n` +
        `    if (t is Timer) {\n` +
        `      t.cancel();\n` +
        `      _timers.remove(t);\n` +
        `    }\n` +
        `  }`
    );
  }

  if (emitter.flags.usesToText) {
    helpers.push("  String _toText(dynamic v) => v == null ? '' : v.toString();");
  }
  if (emitter.flags.usesCmpStr) {
    helpers.push(
      `  int _cmpStr(dynamic a, dynamic b) {\n` +
        `    final sa = _toText(a);\n` +
        `    final sb = _toText(b);\n` +
        `    if (sa == sb) return 0;\n` +
        `    return sa.compareTo(sb) > 0 ? 1 : -1;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSortList) {
    // Stable insertion sort on a copy: JS `list.slice().sort(compare)` semantics without Dart's
    // missing slice() / void List.sort(). Compare returns a number like Array.prototype.sort.
    helpers.push(
      `  dynamic _sortList(dynamic list, dynamic compare) {\n` +
        `    final out = <dynamic>[];\n` +
        `    final src = list as List;\n` +
        `    for (int idx = 0; idx < src.length; idx++) {\n` +
        `      out.add(src[idx]);\n` +
        `    }\n` +
        `    for (int i = 1; i < out.length; i++) {\n` +
        `      final item = out[i];\n` +
        `      var j = i - 1;\n` +
        `      while (j >= 0 && _toNum(compare(out[j], item)) > 0) {\n` +
        `        out[j + 1] = out[j];\n` +
        `        j--;\n` +
        `      }\n` +
        `      out[j + 1] = item;\n` +
        `    }\n` +
        `    return out;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesToNum) {
    helpers.push(
      `  num _toNum(dynamic v) {\n` +
        `    if (v is num) return v;\n` +
        `    if (v is bool) return v ? 1 : 0;\n` +
        `    if (v is String) return num.tryParse(v.trim()) ?? 0;\n` +
        `    return 0;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesToSafeInt) {
    helpers.push(
      `  int _toSafeInt(dynamic v, [int fallback = 0, int? min, int? max]) {\n` +
        `    final n = _toNum(v);\n` +
        `    if (!n.isFinite) return fallback;\n` +
        `    var i = n.toInt();\n` +
        `    if (min != null && i < min) i = min;\n` +
        `    if (max != null && i > max) i = max;\n` +
        `    return i;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSafeMathRound) {
    helpers.push(
      `  num _safeMathRound(dynamic v, String op) {\n` +
        `    final n = _toNum(v);\n` +
        `    if (!n.isFinite) return n;\n` +
        `    if (op == 'floor') return n.floor();\n` +
        `    if (op == 'ceil') return n.ceil();\n` +
        `    return n.round();\n` +
        `  }`
    );
  }
  if (emitter.flags.usesIsTruthy) {
    helpers.push(
      `  bool _isTruthy(dynamic v) {\n` +
        `    if (v == null || v == false) return false;\n` +
        `    if (v is num) return v != 0 && !v.isNaN;\n` +
        `    if (v is String) return v.isNotEmpty;\n` +
        `    return true;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesTypeof) {
    helpers.push(
      `  String _typeof(dynamic v) {\n` +
        `    if (v == null) return 'undefined';\n` +
        `    if (v is num) return 'number';\n` +
        `    if (v is String) return 'string';\n` +
        `    if (v is bool) return 'boolean';\n` +
        `    if (v is Function) return 'function';\n` +
        `    return 'object';\n` +
        `  }`
    );
  }
  if (emitter.flags.usesAdd) {
    helpers.push(
      `  dynamic _add(dynamic a, dynamic b) {\n` +
        `    if (a is num && b is num) return a + b;\n` +
        `    return '\${_toText(a)}\${_toText(b)}';\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSlice) {
    // R89 (CDK-R89-01): JS slice() semantics for String and List (negative indices count from the end).
    helpers.push(
      `  dynamic _slice(dynamic target, [dynamic start = 0, dynamic end]) {\n` +
        `    final len = target is String ? target.length : (target is List ? target.length : 0);\n` +
        `    int norm(dynamic v, int fallback) {\n` +
        `      final raw = _toSafeInt(v, fallback);\n` +
        `      final idx = raw < 0 ? len + raw : raw;\n` +
        `      return idx < 0 ? 0 : (idx > len ? len : idx);\n` +
        `    }\n` +
        `    if (target is! String && target is! List) return target;\n` +
        `    final s = norm(start, 0);\n` +
        `    final e = end == null ? len : norm(end, len);\n` +
        `    if (e <= s) return target is String ? '' : <dynamic>[];\n` +
        `    if (target is String) return target.substring(s, e);\n` +
        `    return (target as List).sublist(s, e);\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSplice) {
    // Round 94 (CDK-R94-02): JS Array.prototype.splice(start, deleteCount, ...items) with JS
    // index normalization (negative start counts from the end, out-of-range clamps) returning the
    // removed items as a fresh list. Blockly emits `list.splice(x, 1)[0]` (GET_REMOVE),
    // `list.splice(i, 1)` (REMOVE) and `list.splice(at, 0, x)` (INSERT) — all three now survive.
    helpers.push(
      `  dynamic _splice(dynamic target, dynamic rawStart, [dynamic deleteCount, List<dynamic> items = const <dynamic>[]]) {\n` +
        `    if (target is! List) return <dynamic>[];\n` +
        `    final len = target.length;\n` +
        `    int normStart(dynamic v) {\n` +
        `      final n = _toNum(v);\n` +
        `      if (!n.isFinite) return 0;\n` +
        `      var i = n.isNegative ? -((-n).floor()) : n.truncate();\n` +
        `      if (i < 0) i = len + i < 0 ? 0 : len + i;\n` +
        `      return i > len ? len : i;\n` +
        `    }\n` +
        `    int normCount(dynamic v, int fallback) {\n` +
        `      if (v == null) return fallback;\n` +
        `      final n = _toNum(v);\n` +
        `      if (!n.isFinite) return fallback;\n` +
        `      final i = n.isNegative ? 0 : n.truncate();\n` +
        `      return i;\n` +
        `    }\n` +
        `    final s = normStart(rawStart);\n` +
        `    var del = normCount(deleteCount, len - s);\n` +
        `    if (s + del > len) del = len - s;\n` +
        `    final removed = target.sublist(s, s + del);\n` +
        `    target.removeRange(s, s + del);\n` +
        `    if (items.isNotEmpty) target.insertAll(s, items);\n` +
        `    return removed;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesShift) {
    // JS Array.prototype.shift(): removes and returns the first item (undefined on an empty list).
    helpers.push(
      `  dynamic _shift(dynamic target) {\n` +
        `    if (target is! List || target.isEmpty) return null;\n` +
        `    return target.removeAt(0);\n` +
        `  }`
    );
  }
  if (emitter.flags.usesUnshift) {
    // JS Array.prototype.unshift(...items): prepends and returns the new length.
    helpers.push(
      `  dynamic _unshift(dynamic target, List<dynamic> items) {\n` +
        `    if (target is! List) return 0;\n` +
        `    if (items.isNotEmpty) target.insertAll(0, items);\n` +
        `    return target.length;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesToFixed) {
    // R89 (CDK-R89-01): JS Number.toFixed(digits) → Dart num.toStringAsFixed(digits).
    helpers.push(
      `  String _toFixed(dynamic value, [dynamic digits = 0]) {\n` +
        `    final n = _toNum(value);\n` +
        `    final d = _toSafeInt(digits, 0, 0, 20);\n` +
        `    if (!n.isFinite) return n.toString();\n` +
        `    return n.toStringAsFixed(d);\n` +
        `  }`
    );
  }
  if (emitter.flags.usesRegex) {
    // R89 (CDK-R89-02): JS RegExp(pattern, flags) → Dart RegExp with the i/m/s/u flags mapped.
    helpers.push(
      `  RegExp _codockRegExp(dynamic pattern, [dynamic flags = '']) {\n` +
        `    final f = _toText(flags);\n` +
        `    return RegExp(_toText(pattern), caseSensitive: !f.contains('i'), multiLine: f.contains('m'), dotAll: f.contains('s'), unicode: f.contains('u'));\n` +
        `  }`
    );
  }
  if (emitter.flags.usesRegexTest) {
    // R89 (CDK-R89-02): JS RegExp.test(input) → Dart hasMatch; non-RegExp receivers keep their own test().
    helpers.push(
      `  bool _regexTest(dynamic re, [dynamic input = '']) {\n` +
        `    if (re is RegExp) return re.hasMatch(_toText(input));\n` +
        `    return _isTruthy(re.test(input));\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSetText) {
    helpers.push(
      `  void _setText(String id, dynamic value) {\n` +
        `    if (!mounted) return;\n` +
        `    setState(() => _stateText[id] = _toText(value));\n` +
        `  }`
    );
  }
  if (emitter.flags.usesGetText) {
    // CDK-R90-01 (U3): the Web runtime reads `#id.textContent`, so a text component answers with
    // its rendered default text before setText() is called; Flutter returned '' instead. Seed the
    // default only for leaf text components (and keep the exact R88b one-liner when there are none).
    const textInitial = uiSeed?.textInitial ?? {};
    const statInitial = uiSeed?.statInitial ?? {};
    const textIds = Object.keys(textInitial);
    const statIds = Object.keys(statInitial);
    if (textIds.length === 0 && statIds.length === 0) {
      helpers.push("  String _getText(String id) => _stateText[id] ?? '';");
    } else {
      const lines: string[] = ['  String _getText(String id) {'];
      for (const id of statIds) {
        const seed = statInitial[id];
        lines.push(
          `    if (id == '${escapeDartStr(id)}') return '${escapeDartStr(seed.label)}' + (_stateText[id] ?? '${escapeDartStr(seed.value)}');`
        );
      }
      for (const id of textIds) {
        lines.push(`    if (id == '${escapeDartStr(id)}') return _stateText[id] ?? '${escapeDartStr(textInitial[id])}';`);
      }
      lines.push("    return _stateText[id] ?? '';");
      lines.push('  }');
      helpers.push(lines.join('\n'));
    }
  }
  if (emitter.flags.usesSetVisible) {
    helpers.push(
      `  void _setVisible(String id, dynamic visible) {\n` +
        `    if (!mounted) return;\n` +
        `    setState(() => _visibleMap[id] = _isTruthy(visible));\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSetValue) {
    helpers.push(
      `  void _setValue(String id, dynamic value) {\n` +
        `    if (!mounted) return;\n` +
        `    setState(() {\n` +
        `      if (value is bool) {\n` +
        `        _switchValues[id] = value;\n` +
        `        _inputValues[id] = value.toString();\n` +
        `      } else {\n` +
        `        final text = _toText(value);\n` +
        `        _inputValues[id] = text;\n` +
        `        if (text == 'true' || text == 'false') {\n` +
        `          _switchValues[id] = text == 'true';\n` +
        `        }\n` +
        `      }\n` +
        `      final tc = _textControllers[id];\n` +
        `      if (tc != null) {\n` +
        `        final nextText = _inputValues[id] ?? '';\n` +
        `        if (tc.text != nextText) tc.text = nextText;\n` +
        `      }\n` +
        `    });\n` +
        `  }`
    );
  }
  if (emitter.flags.usesGetValue) {
    // CDK-R90-01 (U3): a CodockSwitch that has never been toggled answered '' on Flutter while the
    // Web runtime returns String(el.checked) → 'true'/'false' from the initial `checked` prop.
    // Keep the exact R88b helper when the UI JSON has no switch component.
    const switchInitial = uiSeed?.switchInitial ?? {};
    const switchIds = Object.keys(switchInitial);
    if (switchIds.length === 0) {
      helpers.push(
        `  String _getValue(String id) {\n` +
          `    if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';\n` +
          `    if (_switchValues.containsKey(id)) return (_switchValues[id] ?? false).toString();\n` +
          `    return '';\n` +
          `  }`
      );
    } else {
      const lines: string[] = [
        '  String _getValue(String id) {',
        "    if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';",
        "    if (_switchValues.containsKey(id)) return (_switchValues[id] ?? false).toString();",
      ];
      for (const id of switchIds) {
        lines.push(`    if (id == '${escapeDartStr(id)}') return '${switchInitial[id] ? 'true' : 'false'}';`);
      }
      lines.push("    return '';");
      lines.push('  }');
      helpers.push(lines.join('\n'));
    }
  }
  if (emitter.flags.usesSetProgress) {
    helpers.push(
      `  void _setProgress(String id, dynamic pct) {\n` +
        `    if (!mounted) return;\n` +
        `    final n = _toNum(pct);\n` +
        `    final normalized = n.isFinite ? (n.clamp(0, 100) / 100.0) : 0.0;\n` +
        `    setState(() => _progressValues[id] = normalized);\n` +
        `  }`
    );
  }
  const needsIpcHelper =
    emitter.flags.usesKv ||
    emitter.flags.usesNeis ||
    emitter.flags.usesSysApi ||
    emitter.flags.usesHostCall;
  const needsUnavailablePopup =
    emitter.flags.usesUnsupportedPopup || emitter.flags.usesDual || needsIpcHelper;

  if (needsUnavailablePopup) {
    helpers.push(
      `  void _showUnavailable([String? feature]) {\n` +
        `    final label = (feature != null && feature.trim().isNotEmpty) ? '\${feature.trim()} 기능은 ' : '이 기능은 ';\n` +
        `    final msg = '\${label}Bo-dock BDM 환경 전용입니다. 독립 실행(Standalone) 앱에서는 지원되지 않습니다.';\n` +
        `    if (!mounted) return;\n` +
        `    showDialog<void>(\n` +
        `      context: context,\n` +
        `      builder: (ctx) => AlertDialog(\n` +
        `        title: const Text('지원되지 않는 기능 (Standalone)'),\n` +
        `        content: Text(msg),\n` +
        `        actions: <Widget>[\n` +
        `          TextButton(\n` +
        `            onPressed: () => Navigator.of(ctx).pop(),\n` +
        `            child: const Text('확인'),\n` +
        `          ),\n` +
        `        ],\n` +
        `      ),\n` +
        `    );\n` +
        `  }`
    );
  }
  if (needsIpcHelper) {
    helpers.push(
      `  Future<dynamic> _bodockIpcCall(\n` +
        `    String channel, [\n` +
        `    Map<String, dynamic> params = const <String, dynamic>{},\n` +
        `    String? feature,\n` +
        `  ]) async {\n` +
        `    final dynamic raw = await bodockCall(\n` +
        `      'ipc.call',\n` +
        `      jsonEncode(<String, dynamic>{'channel': channel, 'payload': params}),\n` +
        `    );\n` +
        `    if (raw == null || (raw is String && raw.isEmpty)) return null;\n` +
        `    dynamic decoded = raw;\n` +
        `    if (raw is String) {\n` +
        `      try {\n` +
        `        decoded = jsonDecode(raw);\n` +
        `      } catch (_) {\n` +
        `        return raw;\n` +
        `      }\n` +
        `    }\n` +
        `    if (decoded is Map) {\n` +
        `      if (decoded['ok'] == false) {\n` +
        `        final code = decoded['code']?.toString() ?? '';\n` +
        `        if (code == 'E_HOST_API_UNAVAILABLE') {\n` +
        `          _showUnavailable(feature ?? channel);\n` +
        `        }\n` +
        `        return null;\n` +
        `      }\n` +
        `      if (decoded.containsKey('data')) {\n` +
        `        return decoded['data'];\n` +
        `      }\n` +
        `      if (decoded.containsKey('value')) {\n` +
        `        return decoded['value'];\n` +
        `      }\n` +
        `    }\n` +
        `    return decoded;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesToast) {
    helpers.push(
      `  void _bodockToast(dynamic message, [dynamic level = 'info']) {\n` +
        `    final msg = _toText(message);\n` +
        `    final lvl = _toText(level);\n` +
        `    if (_codockIsHost()) {\n` +
        `      bodockCallSync('toast.show', jsonEncode(<String, dynamic>{'message': msg, 'level': lvl}));\n` +
        `    } else if (mounted) {\n` +
        `      ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(msg)));\n` +
        `    }\n` +
        `  }`
    );
  }
  if (emitter.flags.usesBodockSyncDirect) {
    helpers.push(
      `  void _bodockSync(String method, Map<String, dynamic> params) {\n` +
        `    if (_codockIsHost()) {\n` +
        `      bodockCallSync(method, jsonEncode(params));\n` +
        `    } else {\n` +
        `      debugPrint('[Codock Standalone] \$method \$params');\n` +
        `    }\n` +
        `  }`
    );
  }
  if (emitter.flags.usesKv) {
    helpers.push(
      `  Future<void> _bodockKvSet(dynamic key, dynamic value) async {\n` +
        `    final k = _toText(key);\n` +
        `    final v = _toText(value);\n` +
        `    if (_codockIsHost()) {\n` +
        `      await _bodockIpcCall('kv.set', <String, dynamic>{'key': k, 'value': v}, 'kv');\n` +
        `    } else {\n` +
        `      _localKv[k] = v;\n` +
        `    }\n` +
        `  }\n\n` +
        `  Future<String?> _bodockKvGet(dynamic key) async {\n` +
        `    final k = _toText(key);\n` +
        `    if (_codockIsHost()) {\n` +
        `      final res = await _bodockIpcCall('kv.get', <String, dynamic>{'key': k}, 'kv');\n` +
        `      return res == null ? null : _toText(res);\n` +
        `    }\n` +
        `    return _localKv[k];\n` +
        `  }\n\n` +
        `  Future<void> _bodockKvRemove(dynamic key) async {\n` +
        `    final k = _toText(key);\n` +
        `    if (_codockIsHost()) {\n` +
        `      await _bodockIpcCall('kv.remove', <String, dynamic>{'key': k}, 'kv');\n` +
        `    } else {\n` +
        `      _localKv.remove(k);\n` +
        `    }\n` +
        `  }`
    );
  }
  if (emitter.flags.usesNeis) {
    helpers.push(
      `  Future<dynamic> _bodockNeisCall(String method, [Map<String, dynamic> params = const <String, dynamic>{}]) async {\n` +
        `    if (_codockIsHost()) {\n` +
        `      return await _bodockIpcCall('neis.\$method', params, 'NEIS (\$method)');\n` +
        `    }\n` +
        `    _showUnavailable('NEIS (\$method)');\n` +
        `    return null;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesSysApi) {
    helpers.push(
      `  Future<dynamic> _bodockSysApiDirectCall(String channel, [Map<String, dynamic> params = const <String, dynamic>{}]) async {\n` +
        `    if (_codockIsHost()) {\n` +
        `      return await _bodockIpcCall(channel, params, 'sysApi (\$channel)');\n` +
        `    }\n` +
        `    _showUnavailable('sysApi (\$channel)');\n` +
        `    return null;\n` +
        `  }\n` +
        `  Future<dynamic> _bodockSysApiCall(String method, [Map<String, dynamic> params = const <String, dynamic>{}]) async {\n` +
        `    if (_codockIsHost()) {\n` +
        `      return await _bodockIpcCall('sysApi.\$method', params, 'sysApi (\$method)');\n` +
        `    }\n` +
        `    _showUnavailable('sysApi (\$method)');\n` +
        `    return null;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesHostCall) {
    helpers.push(
      `  Future<dynamic> _bodockHostCall(String method, [dynamic params]) async {\n` +
        `    final channel = method.startsWith('cloud.')\n` +
        `        ? 'cloud-core.\${method.substring(6)}'\n` +
        `        : (method.startsWith('tbp.') ? 'sys-tbp.\${method.substring(4)}' : method);\n` +
        `    if (_codockIsHost()) {\n` +
        `      final map = params is Map<String, dynamic> ? params : <String, dynamic>{'arg': params};\n` +
        `      return await _bodockIpcCall(channel, map, method);\n` +
        `    }\n` +
        `    _showUnavailable(method);\n` +
        `    return null;\n` +
        `  }`
    );
  }
  if (emitter.flags.usesUnsupportedPopup) {
    helpers.push(
      `  void _codockShowUnsupportedPopup([String? feature]) => _showUnavailable(feature);`
    );
  }
  if (emitter.flags.usesDual) {
    helpers.push(
      `  Future<dynamic> _codockDual({\n` +
        `    required dynamic Function() bdm,\n` +
        `    dynamic Function()? standalone,\n` +
        `    String? feature,\n` +
        `  }) async {\n` +
        `    if (_codockIsHost()) {\n` +
        `      return await bdm();\n` +
        `    }\n` +
        `    if (standalone == null) {\n` +
        `      _showUnavailable(feature);\n` +
        `      return null;\n` +
        `    }\n` +
        `    return await standalone();\n` +
        `  }`
    );
  }
  if (emitter.flags.usesNow) {
    // Matches JS codock.now() ko-KR formatting without requiring package:intl (dart_eval compatible)
    helpers.push(
      `  String _codockNow(dynamic fmt) {\n` +
        `    final now = DateTime.now();\n` +
        `    final f = fmt?.toString() ?? 'datetime';\n` +
        `    if (f == 'iso') return now.toIso8601String();\n` +
        `    if (f == 'date') return '\${now.year}. \${now.month}. \${now.day}.';\n` +
        `    final period = now.hour < 12 ? '오전' : '오후';\n` +
        `    final h12 = now.hour % 12 == 0 ? 12 : now.hour % 12;\n` +
        `    if (f == 'time') return '\$period \${h12.toString().padLeft(2, '0')}:\${now.minute.toString().padLeft(2, '0')}:\${now.second.toString().padLeft(2, '0')}';\n` +
        `    return '\${now.year}. \${now.month}. \${now.day}. \$period \$h12:\${now.minute.toString().padLeft(2, '0')}:\${now.second.toString().padLeft(2, '0')}';\n` +
        `  }`
    );
  }

  if (emitter.flags.usesUnsupportedCodockApi) {
    helpers.push(
      `  dynamic _codockUnsupported(String api) {\n` +
        `    debugPrint('[Codock] 웹/Electron 전용 API는 Flutter에서 지원되지 않습니다: ' + api);\n` +
        `    return null;\n` +
        `  }`
    );
  }

  const extraImports: string[] = [];
  if (
    emitter.flags.usesToast ||
    emitter.flags.usesBodockSyncDirect ||
    needsIpcHelper
  ) {
    extraImports.push("import 'dart:convert';");
  }
  if (emitter.flags.usesAsyncTimer) {
    extraImports.push("import 'dart:async';");
  }
  if (emitter.flags.usesMath) {
    extraImports.push("import 'dart:math' as _math;");
  }

  const handlerParts = [
    ...clickMethodBlocks,
    ...changeMethodBlocks,
    ...(onStartMethod ? [onStartMethod] : []),
    handleActionDart,
    handleChangeDart,
  ];

  return {
    hasLogic,
    hasRealHandlers,
    extraImports,
    stateFieldsDart: stateFieldLines.join('\n'),
    lifecycleDart: lifecycleParts.join('\n\n'),
    helperMethodsDart: helpers.join('\n\n'),
    userFunctionsDart: userFuncBlocks.join('\n\n'),
    handlersDart: handlerParts.join('\n\n'),
  };
}
