/**
 * Codock Dual-Runtime (BDM + Standalone) Compliance Analyzer & 2-Branch Gate.
 *
 * Enforces the architectural rule:
 * - Common APIs (UI, local storage, toast, theme, timer, pure logic) may be written as
 *   a single unified codebase running in both Bo-dock BDM and Standalone apps.
 * - Host-Only APIs (school, neis, timetable, cloud/kv, tbp/sysApi, widget, module.open,
 *   Dart bodockCall) MUST be explicitly split into 2 branches:
 *     1) BDM branch (runs inside Bo-dock host)
 *     2) Standalone branch (alternative / Node.js fallback OR 'unsupported' popup)
 * - Standalone-Only APIs (`codock.node.*`) MUST live inside the Standalone branch when
 *   targeting common BDM + Standalone execution.
 *
 * 100% browser- and Node-safe (zero Node built-in imports).
 */

import { stripCodeComments } from './bdm-manifest';

export type DualRuntimeApiCategory =
  | 'school'
  | 'neis'
  | 'timetable'
  | 'cloud'
  | 'tbp'
  | 'widget'
  | 'module'
  | 'dart-host'
  | 'node';

export type DualRuntimeViolationKind =
  | 'unbranched-host-api'
  | 'unbranched-node-api'
  | 'missing-standalone-branch'
  | 'missing-bdm-branch'
  | 'host-api-in-standalone'
  | 'node-api-in-bdm';

export interface DualRuntimeViolation {
  api: string;
  category: DualRuntimeApiCategory;
  kind: DualRuntimeViolationKind;
  message: string;
}

export interface DualRuntimeReport {
  /** True when the code is either purely unified-common or every host/node API is cleanly 2-branched. */
  compliant: boolean;
  /** 'unified-common' (runs identically in BDM & Standalone), 'dual-branched' (clean 2-branch split), or 'violation'. */
  mode: 'unified-common' | 'dual-branched' | 'violation';
  hostApisUsed: string[];
  nodeApisUsed: string[];
  dualBlockCount: number;
  violations: DualRuntimeViolation[];
  summaryKo: string;
}

interface ApiMatch {
  api: string;
  category: DualRuntimeApiCategory;
  start: number;
  end: number;
}

interface BranchSpan {
  role: 'bdm' | 'standalone';
  start: number;
  end: number;
}

interface MaskedCode {
  /** Comment-stripped code with string/template/regex literal bodies replaced by spaces (same indices!). */
  masked: string;
  /** Comment-stripped original code. */
  stripped: string;
}

const PROP_ACCESS = `(?:\\??\\.\\s*[A-Za-z_$][\\w$]*|(?:\\?\\.)?\\s*\\[[^\\]]*\\])`;
const SDK_RECEIVER = `(?:\\(\\s*(?:(?:window|globalThis|self|frames|top|parent|global)\\s*\\??\\.\\s*)?(?:codock|BodockSDK)\\s*\\)|\\b(?:(?:window|globalThis|self|frames|top|parent|global)\\s*\\??\\.\\s*)?(?:codock|BodockSDK))`;
const HOST_API_PATTERNS: Array<{ category: DualRuntimeApiCategory; re: RegExp }> = [
  { category: 'school', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*school\\s*${PROP_ACCESS}`, 'g') },
  { category: 'neis', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*neis\\s*${PROP_ACCESS}`, 'g') },
  { category: 'timetable', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*timetable\\s*${PROP_ACCESS}`, 'g') },
  { category: 'cloud', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*cloud\\s*${PROP_ACCESS}`, 'g') },
  { category: 'tbp', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*(?:tbp|sysApi)\\s*${PROP_ACCESS}`, 'g') },
  { category: 'widget', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*widget\\s*${PROP_ACCESS}`, 'g') },
  { category: 'module', re: new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*module\\s*(?:\\??\\.\\s*open\\b|(?:\\?\\.)?\\s*\\[\\s*['"\`]open['"\`]\\s*\\])`, 'g') },
  { category: 'dart-host', re: /\bbodockCall(?:Sync)?\s*\(/g },
];

const makeBracketRe = (propPattern: string, includeBodock = true): RegExp => {
  const sdk = includeBodock ? '(?:codock|BodockSDK)' : '(?:codock|codockDesktop)';
  const glob = '(?:window|globalThis|self|frames|top|parent|global)';
  const target = `(?:${glob}\\s*(?:\\?\\.)?(?:\\.\\s*${sdk}\\b|\\s*\\[\\s*['"\`]${sdk}['"\`]\\s*\\])|${sdk}\\b)`;
  return new RegExp(
    `\\b${sdk}\\s*(?:\\?\\.)?\\s*\\[\\s*['"\`]${propPattern}['"\`]\\s*\\]` +
      `|\\b${glob}\\s*(?:\\?\\.)?\\s*\\[\\s*['"\`]${sdk}['"\`]\\s*\\]\\s*(?:\\??\\.\\s*${propPattern}\\b|(?:\\?\\.)?\\s*\\[\\s*['"\`]${propPattern}['"\`]\\s*\\])` +
      `|\\{[^}]*\\b${propPattern}\\b[^}]*\\}\\s*=\\s*\\(?\\s*${target}\\s*\\)?` +
      `|\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*${target}\\s*,\\s*['"\`]${propPattern}['"\`]`,
    'g'
  );
};

const HOST_BRACKET_PATTERNS: Array<{ category: DualRuntimeApiCategory; re: RegExp }> = [
  { category: 'school', re: makeBracketRe('school', true) },
  { category: 'neis', re: makeBracketRe('neis', true) },
  { category: 'timetable', re: makeBracketRe('timetable', true) },
  { category: 'cloud', re: makeBracketRe('cloud', true) },
  { category: 'tbp', re: makeBracketRe('(?:tbp|sysApi)', true) },
  { category: 'widget', re: makeBracketRe('widget', true) },
  { category: 'module', re: makeBracketRe('module', true) },
];

const STANDALONE_ONLY_PATTERNS: Array<{ category: DualRuntimeApiCategory; re: RegExp }> = [
  { category: 'node', re: new RegExp(`\\b(?:codock\\s*\\??\\.\\s*node\\s*${PROP_ACCESS}|codockDesktop\\s*(?:\\??\\.\\s*node\\w*|(?:\\?\\.)?\\s*\\[\\s*['"\`]node\\w*['"\`]\\s*\\]))`, 'g') },
];

const STANDALONE_BRACKET_PATTERNS: Array<{ category: DualRuntimeApiCategory; re: RegExp }> = [
  { category: 'node', re: makeBracketRe('node\\w*', false) },
];

export const UNIVERSAL_COMMON_API_NAMESPACES = [
  'ui',
  'storage',
  'kv',
  'toast',
  'alert',
  'theme',
  'clipboard',
  'openUrl',
  'now',
  'delay',
  'log',
  'event',
  'env',
  'dual',
  'showUnsupportedPopup',
  'onStart',
  'onClick',
  'onChange',
] as const;

export const HOST_ONLY_API_LABELS_KO: Record<DualRuntimeApiCategory, string> = {
  school: '학교 정보(school)',
  neis: '급식·학사(neis)',
  timetable: '시간표(timetable)',
  cloud: '클라우드(cloud)',
  tbp: 'TBP/시스템 API(tbp/sysApi)',
  widget: '보독 위젯(widget)',
  module: '모듈 열기(module.open)',
  'dart-host': 'Flutter 호스트 브릿지(bodockCall)',
  node: 'Node.js 전용(codock.node)',
};

/**
 * Replaces string/template literal contents with spaces while keeping identical character indices
 * so brace/paren matching and API regex scans never false-match text inside string literals.
 */
function buildMaskedCode(rawCode: string): MaskedCode {
  const stripped = stripCodeComments(rawCode ?? '');
  const len = stripped.length;
  const chars = stripped.split('');
  const templateBraceStack: number[] = [];
  let inTemplate = false;
  let canStartRegex = true;
  let i = 0;

  const parenIsControlHeaderStack: boolean[] = [];
  const braceIsExprStack: boolean[] = [];
  let prevWord = '';
  let afterDot = false;

  while (i < len) {
    if (inTemplate) {
      const ch = stripped[i];
      if (ch === '\\' && i + 1 < len) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
        continue;
      }
      if (ch === '`') {
        chars[i] = ' ';
        inTemplate = false;
        i += 1;
        continue;
      }
      if (ch === '$' && i + 1 < len && stripped[i + 1] === '{') {
        templateBraceStack.push(0);
        inTemplate = false;
        canStartRegex = true;
        i += 2;
        continue;
      }
      chars[i] = ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }

    const ch = stripped[i];
    if (ch === "'" || ch === '"') {
      const isTriple = stripped.startsWith(ch.repeat(3), i);
      const delimLen = isTriple ? 3 : 1;
      for (let k = 0; k < delimLen; k++) chars[i + k] = ' ';
      i += delimLen;
      while (i < len) {
        if (stripped[i] === '\\' && i + 1 < len) {
          chars[i] = ' ';
          chars[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (isTriple && stripped.startsWith(ch.repeat(3), i)) {
          for (let k = 0; k < 3; k++) chars[i + k] = ' ';
          i += 3;
          break;
        }
        if (!isTriple && (stripped[i] === ch || stripped[i] === '\n')) {
          if (stripped[i] === ch) chars[i] = ' ';
          i += 1;
          break;
        }
        chars[i] = stripped[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      canStartRegex = false;
      continue;
    }

    if (ch === '`') {
      chars[i] = ' ';
      inTemplate = true;
      canStartRegex = false;
      i += 1;
      continue;
    }

    if (ch === '/' && canStartRegex && i + 1 < len && stripped[i + 1] !== '/' && stripped[i + 1] !== '*') {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < len && stripped[j] !== '\n') {
        if (stripped[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (stripped[j] === '[') {
          inClass = true;
        } else if (stripped[j] === ']') {
          inClass = false;
        } else if (stripped[j] === '/' && !inClass) {
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        while (j < len && /[a-z]/i.test(stripped[j])) j += 1;
        for (let k = i; k < j; k += 1) {
          chars[k] = stripped[k] === '\n' ? '\n' : ' ';
        }
        i = j;
        canStartRegex = false;
        continue;
      }
    }

    if (ch === '{' && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
    } else if (ch === '}' && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1];
      if (depth === 0) {
        templateBraceStack.pop();
        inTemplate = true;
      } else {
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      }
    }
    if (!/\s/.test(ch)) {
      if (/[a-zA-Z0-9_$]/.test(ch)) {
        let endId = i;
        while (endId < len && /[a-zA-Z0-9_$]/.test(stripped[endId])) endId += 1;
        const word = stripped.slice(i, endId);
        prevWord = afterDot ? '' : word;
        canStartRegex = !afterDot && /^(?:return|case|throw|yield|await|typeof|void|delete|in|of|instanceof|new|else|do|default)$/.test(word);
        afterDot = false;
        i = endId;
        continue;
      } else if ((ch === '+' && stripped[i + 1] === '+') || (ch === '-' && stripped[i + 1] === '-')) {
        // Postfix `++`/`--` (when canStartRegex is false, e.g. `a++ / 2`) keeps canStartRegex = false
        prevWord = '';
        afterDot = false;
        i += 2;
        continue;
      } else if (ch === '(') {
        parenIsControlHeaderStack.push(/^(?:if|while|for|with)$/.test(prevWord));
        prevWord = '';
        afterDot = false;
        canStartRegex = true;
      } else if (ch === ')') {
        const closedControlHeader = parenIsControlHeaderStack.pop() ?? false;
        prevWord = '';
        afterDot = false;
        canStartRegex = closedControlHeader;
      } else if (ch === '{') {
        const prevNonWs = stripped.slice(0, i).trimEnd().slice(-1);
        const isExprBrace =
          prevWord !== ''
            ? /^(?:return|throw|yield|await|typeof|void|delete|in|of|instanceof|new|case|default)$/.test(prevWord)
            : canStartRegex && prevNonWs !== '' && prevNonWs !== ')' && prevNonWs !== ';' && prevNonWs !== '{' && prevNonWs !== '}';
        braceIsExprStack.push(isExprBrace);
        prevWord = '';
        afterDot = false;
        canStartRegex = true;
      } else if (ch === '}') {
        const closedExprBrace = braceIsExprStack.pop() ?? false;
        prevWord = '';
        afterDot = false;
        canStartRegex = !closedExprBrace;
      } else if (ch === '.') {
        prevWord = '';
        afterDot = true;
        canStartRegex = false;
      } else {
        prevWord = '';
        afterDot = false;
        canStartRegex = /[\[,;:?=!&|+\-*%^~<>]/.test(ch);
      }
    }
    i += 1;
  }

  return { masked: chars.join(''), stripped };
}

function findMatchingDelimiter(masked: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipWhitespace(str: string, idx: number): number {
  let i = idx;
  while (i < str.length && /\s/.test(str[i])) i += 1;
  return i;
}

function splitTopLevelObjectProps(
  masked: string,
  stripped: string,
  objStart: number,
  objEnd: number
): Map<string, { valueStart: number; valueEnd: number; rawValue: string; isMethodShorthand: boolean }> {
  const props = new Map<string, { valueStart: number; valueEnd: number; rawValue: string; isMethodShorthand: boolean }>();
  let i = objStart + 1;

  while (i < objEnd) {
    i = skipWhitespace(masked, i);
    if (i >= objEnd) break;
    if (masked[i] === ',') {
      i += 1;
      continue;
    }

    // Parse identifier property name
    const keyMatch = /^[A-Za-z_$][\w$]*/.exec(masked.slice(i, objEnd));
    if (!keyMatch) {
      // Skip until next top-level comma
      let depthP = 0;
      let depthB = 0;
      let depthBr = 0;
      while (i < objEnd) {
        const c = masked[i];
        if (c === '(') depthP++;
        else if (c === ')') depthP--;
        else if (c === '{') depthB++;
        else if (c === '}') depthB--;
        else if (c === '[') depthBr++;
        else if (c === ']') depthBr--;
        else if (c === ',' && depthP === 0 && depthB === 0 && depthBr === 0) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    let key = keyMatch[0];
    let cursor = skipWhitespace(masked, i + key.length);

    // Handle `async bdm() { ... }` method shorthand
    if (key === 'async') {
      const nextIdent = /^[A-Za-z_$][\w$]*/.exec(masked.slice(cursor, objEnd));
      if (nextIdent) {
        key = nextIdent[0];
        cursor = skipWhitespace(masked, cursor + key.length);
      }
    }

    // Method shorthand: `bdm() { ... }`
    if (masked[cursor] === '(') {
      const closeParen = findMatchingDelimiter(masked, cursor, '(', ')');
      if (closeParen === -1 || closeParen >= objEnd) break;
      const bodyStart = skipWhitespace(masked, closeParen + 1);
      if (masked[bodyStart] === '{') {
        const bodyEnd = findMatchingDelimiter(masked, bodyStart, '{', '}');
        if (bodyEnd === -1 || bodyEnd > objEnd) break;
        props.set(key, {
          valueStart: i,
          valueEnd: bodyEnd + 1,
          rawValue: stripped.slice(i, bodyEnd + 1).trim(),
          isMethodShorthand: true,
        });
        i = bodyEnd + 1;
        continue;
      }
    }

    if (masked[cursor] !== ':') {
      // Shorthand property like `{ bdm, standalone }`
      const valStart = i;
      const valEnd = i + key.length;
      props.set(key, {
        valueStart: valStart,
        valueEnd: valEnd,
        rawValue: stripped.slice(valStart, valEnd).trim(),
        isMethodShorthand: false,
      });
      i = cursor;
      continue;
    }

    const valStart = skipWhitespace(stripped, cursor + 1);
    let depthP = 0;
    let depthB = 0;
    let depthBr = 0;
    let k = valStart;
    while (k < objEnd) {
      const c = masked[k];
      if (c === '(') depthP++;
      else if (c === ')') depthP--;
      else if (c === '{') depthB++;
      else if (c === '}') depthB--;
      else if (c === '[') depthBr++;
      else if (c === ']') depthBr--;
      else if (c === ',' && depthP === 0 && depthB === 0 && depthBr === 0) {
        break;
      }
      k += 1;
    }
    props.set(key, {
      valueStart: valStart,
      valueEnd: k,
      rawValue: stripped.slice(valStart, k).trim(),
      isMethodShorthand: false,
    });
    i = k + 1;
  }

  return props;
}

function isFunctionExpressionOrIdent(raw: string, isMethodShorthand: boolean): boolean {
  if (isMethodShorthand) return true;
  if (!raw) return false;
  if (/^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(raw)) return true;
  if (/^(?:async\s+)?function\b/.test(raw)) return true;
  // Function reference identifier (e.g. `bdm: runBdmFlow` or `{ bdm, standalone }`)
  if (/^[A-Za-z_$][\w$.]*$/.test(raw) && raw !== 'null' && raw !== 'undefined' && raw !== 'false' && raw !== 'true') {
    return true;
  }
  return false;
}

function isUnsupportedLiteral(raw: string): boolean {
  return /^['"]unsupported['"]$/.test(raw.trim());
}

function scanApiMatches(masked: string, patterns: Array<{ category: DualRuntimeApiCategory; re: RegExp }>): ApiMatch[] {
  const matches: ApiMatch[] = [];
  for (const { category, re } of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked)) !== null) {
      const api = m[0].replace(/\s*\($/, '');
      matches.push({
        api,
        category,
        start: m.index,
        end: m.index + m[0].length,
      });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

function findEnclosingSpan(pos: number, spans: BranchSpan[]): BranchSpan | null {
  let best: BranchSpan | null = null;
  for (const s of spans) {
    if (pos >= s.start && pos < s.end) {
      if (!best || (s.end - s.start) < (best.end - best.start)) {
        best = s;
      }
    }
  }
  return best;
}

/**
 * Analyzes TypeScript/JavaScript/Dart code for Codock Dual-Runtime (BDM + Standalone) compliance.
 */
export function analyzeDualRuntimeCompliance(rawCode: string): DualRuntimeReport {
  const { masked, stripped } = buildMaskedCode(rawCode ?? '');
  const branchSpans: BranchSpan[] = [];
  const violations: DualRuntimeViolation[] = [];
  let dualBlockCount = 0;

  // 1. Scan `codock.dual({ bdm: ..., standalone: ... })` calls
  const dualCallRe = new RegExp(`${SDK_RECEIVER}\\s*\\??\\.\\s*dual\\s*(?:<[^>]*>\\s*)?\\(`, 'g');
  let dm: RegExpExecArray | null;
  while ((dm = dualCallRe.exec(masked)) !== null) {
    const openParen = dm.index + dm[0].length - 1;
    const closeParen = findMatchingDelimiter(masked, openParen, '(', ')');
    if (closeParen === -1) continue;

    const argStart = skipWhitespace(masked, openParen + 1);
    if (masked[argStart] !== '{') {
      violations.push({
        api: 'codock.dual',
        category: 'tbp',
        kind: 'missing-standalone-branch',
        message: 'codock.dual(...) 호출은 { bdm: () => ..., standalone: () => ... | "unsupported" } 객체 형식이어야 합니다.',
      });
      continue;
    }

    const objEnd = findMatchingDelimiter(masked, argStart, '{', '}');
    if (objEnd === -1 || objEnd > closeParen) continue;

    const props = splitTopLevelObjectProps(masked, stripped, argStart, objEnd);
    const bdmProp = props.get('bdm');
    const standaloneProp = props.get('standalone');

    const hasValidBdm = Boolean(bdmProp && isFunctionExpressionOrIdent(bdmProp.rawValue, bdmProp.isMethodShorthand));
    const hasValidStandalone = Boolean(
      standaloneProp &&
        (isFunctionExpressionOrIdent(standaloneProp.rawValue, standaloneProp.isMethodShorthand) ||
          isUnsupportedLiteral(standaloneProp.rawValue))
    );

    if (!hasValidBdm) {
      violations.push({
        api: 'codock.dual',
        category: 'tbp',
        kind: 'missing-bdm-branch',
        message: 'codock.dual({ bdm, standalone })에 BDM 실행용 `bdm` 함수를 반드시 지정해야 합니다.',
      });
    }
    if (!hasValidStandalone) {
      violations.push({
        api: 'codock.dual',
        category: 'tbp',
        kind: 'missing-standalone-branch',
        message:
          'codock.dual({ bdm, standalone })에 Standalone 실행용 `standalone` 함수(대체/Node.js) 또는 `"unsupported"`(미지원 팝업)를 반드시 지정해야 합니다.',
      });
    }

    if (hasValidBdm && bdmProp) {
      branchSpans.push({ role: 'bdm', start: bdmProp.valueStart, end: bdmProp.valueEnd });
    }
    if (hasValidStandalone && standaloneProp) {
      branchSpans.push({ role: 'standalone', start: standaloneProp.valueStart, end: standaloneProp.valueEnd });
    }
    if (hasValidBdm && hasValidStandalone) {
      dualBlockCount += 1;
    }
  }

  // Helper: classify pure runtime condition expression inside `(...)`
  const parseRuntimeCond = (condText: string): { meansBdm: boolean } | null => {
    const trimmed = condText.trim();
    const m = /^(!\s*)?(?:codock\.env\.(isBdm|isStandalone)|_codockIsHost\s*\(\s*\))$/.exec(trimmed);
    if (!m) return null;
    const negated = Boolean(m[1]);
    const prop = m[2]; // 'isBdm' | 'isStandalone' | undefined (_codockIsHost)
    return { meansBdm: prop === 'isStandalone' ? negated : !negated };
  };

  // 2. Scan explicit 2-sided `if (codock.env.isBdm) { ... } [else if (...) { ... }]* [else { ... }]`
  const ifEnvRe = /\bif\s*\(\s*(!\s*)?(?:codock\.env\.(isBdm|isStandalone)|_codockIsHost\s*\(\s*\))\s*\)/g;
  const consumedIfIndices = new Set<number>();
  let im: RegExpExecArray | null;
  while ((im = ifEnvRe.exec(masked)) !== null) {
    if (consumedIfIndices.has(im.index)) continue;
    const negated = Boolean(im[1]);
    const prop = im[2]; // 'isBdm' | 'isStandalone' | undefined (_codockIsHost)
    const condMeansBdm = prop === 'isStandalone' ? negated : !negated;
    const thenRole: BranchSpan['role'] = condMeansBdm ? 'bdm' : 'standalone';
    const oppositeRole: BranchSpan['role'] = condMeansBdm ? 'standalone' : 'bdm';

    const thenStart = skipWhitespace(masked, im.index + im[0].length);
    if (masked[thenStart] !== '{') continue;
    const thenEnd = findMatchingDelimiter(masked, thenStart, '{', '}');
    if (thenEnd === -1) continue;

    let cursor = skipWhitespace(masked, thenEnd + 1);
    const hasElse = masked.startsWith('else', cursor) && !/[\w$]/.test(masked[cursor + 4] ?? '');
    if (!hasElse) {
      // One-sided `if (codock.env.isBdm) { ... }` without `else`: check if it uses host APIs
      const thenSlice = masked.slice(thenStart, thenEnd + 1);
      const thenRawSlice = stripped.slice(thenStart, thenEnd + 1);
      const innerHostMatches = [
        ...scanApiMatches(thenSlice, HOST_API_PATTERNS),
        ...scanApiMatches(thenRawSlice, HOST_BRACKET_PATTERNS).filter((m) => thenSlice[m.start] !== ' '),
      ];
      if (condMeansBdm && innerHostMatches.length > 0) {
        for (const hm of innerHostMatches) {
          violations.push({
            api: hm.api,
            category: hm.category,
            kind: 'missing-standalone-branch',
            message: `${hm.api} 호출이 BDM 분기만 있고 Standalone 분기(else)가 없습니다. else 분기에 대체 로직(또는 codock.showUnsupportedPopup)을 작성하거나 codock.dual({ bdm, standalone })을 사용하세요.`,
          });
        }
        // Mark span so we don't duplicate as unbranched-host-api
        branchSpans.push({ role: 'bdm', start: thenStart, end: thenEnd + 1 });
      }
      continue;
    }

    // Walk `else { ... }` or `else if (...) { ... } [else if (...) { ... }]* [else { ... }]` chain.
    // Every branch after the outer `else` can only execute when the outer runtime condition is false.
    const oppositeSpans: BranchSpan[] = [];
    let hasCompleteOppositeBranch = false;

    while (masked.startsWith('else', cursor) && !/[\w$]/.test(masked[cursor + 4] ?? '')) {
      const elseBodyStart = skipWhitespace(masked, cursor + 4);
      if (masked[elseBodyStart] === '{') {
        const elseBodyEnd = findMatchingDelimiter(masked, elseBodyStart, '{', '}');
        if (elseBodyEnd === -1) break;
        oppositeSpans.push({ role: oppositeRole, start: elseBodyStart, end: elseBodyEnd + 1 });
        hasCompleteOppositeBranch = true;
        break;
      }
      if (masked.startsWith('if', elseBodyStart) && !/[\w$]/.test(masked[elseBodyStart + 2] ?? '')) {
        consumedIfIndices.add(elseBodyStart);
        const subParenStart = skipWhitespace(masked, elseBodyStart + 2);
        if (masked[subParenStart] !== '(') break;
        const subParenEnd = findMatchingDelimiter(masked, subParenStart, '(', ')');
        if (subParenEnd === -1) break;
        const subCondInfo = parseRuntimeCond(masked.slice(subParenStart + 1, subParenEnd));
        if (subCondInfo && subCondInfo.meansBdm !== condMeansBdm) {
          hasCompleteOppositeBranch = true;
        }
        const subBodyStart = skipWhitespace(masked, subParenEnd + 1);
        if (masked[subBodyStart] !== '{') break;
        const subBodyEnd = findMatchingDelimiter(masked, subBodyStart, '{', '}');
        if (subBodyEnd === -1) break;
        oppositeSpans.push({ role: oppositeRole, start: subBodyStart, end: subBodyEnd + 1 });
        cursor = skipWhitespace(masked, subBodyEnd + 1);
        continue;
      }
      break;
    }

    if (oppositeSpans.length === 0) continue;

    for (const sp of oppositeSpans) {
      branchSpans.push(sp);
    }

    if (hasCompleteOppositeBranch) {
      branchSpans.push({ role: thenRole, start: thenStart, end: thenEnd + 1 });
      dualBlockCount += 1;
    } else if (condMeansBdm) {
      // `if (codock.env.isBdm) { hostApi(); } else if (otherFlag) { ... }` without final `else`:
      // Standalone has an uncovered path when `otherFlag` is falsy.
      const thenSlice = masked.slice(thenStart, thenEnd + 1);
      const thenRawSlice = stripped.slice(thenStart, thenEnd + 1);
      const innerHostMatches = [
        ...scanApiMatches(thenSlice, HOST_API_PATTERNS),
        ...scanApiMatches(thenRawSlice, HOST_BRACKET_PATTERNS).filter((m) => thenSlice[m.start] !== ' '),
      ];
      for (const hm of innerHostMatches) {
        violations.push({
          api: hm.api,
          category: hm.category,
          kind: 'missing-standalone-branch',
          message: `${hm.api} 호출이 BDM 분기 후 else if 체인으로만 분기되어 최종 else(Standalone 기본 분기)가 없습니다. else 분기에 대체 로직(또는 codock.showUnsupportedPopup)을 추가하거나 codock.dual({ bdm, standalone })을 사용하세요.`,
        });
      }
      if (innerHostMatches.length > 0) {
        branchSpans.push({ role: 'bdm', start: thenStart, end: thenEnd + 1 });
      }
    }
  }

  // 2b. Scan ternary expressions: `codock.env.isBdm ? bdmExpr : standaloneExpr` (and negated / `_codockIsHost()`)
  const ternaryCondRe = /(!\s*)?(?:codock\.env\.(isBdm|isStandalone)|_codockIsHost\s*\(\s*\))/g;
  let tm: RegExpExecArray | null;
  while ((tm = ternaryCondRe.exec(masked)) !== null) {
    let condStart = tm.index;
    let condEnd = tm.index + tm[0].length;

    // Expand enclosing balanced parentheses and leading `!` negations around the condition,
    // e.g. `!(codock.env.isBdm)` or `(!(!(codock.env.isBdm)))`.
    let negated = Boolean(tm[1]);
    while (true) {
      let prevIdx = condStart - 1;
      while (prevIdx >= 0 && /\s/.test(masked[prevIdx])) prevIdx -= 1;
      const nextIdx = skipWhitespace(masked, condEnd);
      if (prevIdx >= 0 && masked[prevIdx] === '(' && masked[nextIdx] === ')') {
        condStart = prevIdx;
        condEnd = nextIdx + 1;
        continue;
      }
      if (prevIdx >= 0 && masked[prevIdx] === '!' && masked[prevIdx - 1] !== '!' && masked[prevIdx - 1] !== '=') {
        // Count consecutive `!` operators directly preceding condStart
        let bangIdx = prevIdx;
        while (bangIdx >= 0 && masked[bangIdx] === '!') {
          negated = !negated;
          condStart = bangIdx;
          bangIdx -= 1;
          while (bangIdx >= 0 && /\s/.test(masked[bangIdx])) bangIdx -= 1;
        }
        continue;
      }
      if (prevIdx >= 0 && masked[prevIdx] === '!' && masked[prevIdx - 1] === '!') {
        let bangIdx = prevIdx;
        while (bangIdx >= 0 && masked[bangIdx] === '!') {
          negated = !negated;
          condStart = bangIdx;
          bangIdx -= 1;
        }
        continue;
      }
      break;
    }

    // Reject compound OR/nullish conditions like `foo || codock.env.isBdm ? ... : ...`
    // because the consequent could run in Standalone when `foo` is truthy.
    let beforeIdx = condStart - 1;
    while (beforeIdx >= 0 && /\s/.test(masked[beforeIdx])) beforeIdx -= 1;
    if (
      beforeIdx >= 1 &&
      ((masked[beforeIdx] === '|' && masked[beforeIdx - 1] === '|') ||
        (masked[beforeIdx] === '?' && masked[beforeIdx - 1] === '?') ||
        (masked[beforeIdx] === '&' && masked[beforeIdx - 1] === '&'))
    ) {
      continue;
    }

    const qIdx = skipWhitespace(masked, condEnd);
    // Must be ternary `?`, NOT optional chaining `?.` or nullish coalescing `??`
    if (masked[qIdx] !== '?' || masked[qIdx + 1] === '.' || masked[qIdx + 1] === '?') {
      continue;
    }

    // Find matching `:` at delimiter depth 0 and nested ternary depth 0
    let depthP = 0;
    let depthB = 0;
    let depthBr = 0;
    let nestedTernary = 0;
    let colonIdx = -1;
    for (let i = qIdx + 1; i < masked.length; i += 1) {
      const c = masked[i];
      if (c === '(') depthP += 1;
      else if (c === ')') {
        if (depthP === 0) break;
        depthP -= 1;
      } else if (c === '{') depthB += 1;
      else if (c === '}') {
        if (depthB === 0) break;
        depthB -= 1;
      } else if (c === '[') depthBr += 1;
      else if (c === ']') {
        if (depthBr === 0) break;
        depthBr -= 1;
      } else if (depthP === 0 && depthB === 0 && depthBr === 0) {
        if (c === '?' && masked[i + 1] !== '.' && masked[i + 1] !== '?' && masked[i - 1] !== '?') {
          nestedTernary += 1;
        } else if (c === ':') {
          if (nestedTernary === 0) {
            colonIdx = i;
            break;
          }
          nestedTernary -= 1;
        } else if (c === ';') {
          break;
        }
      }
    }
    if (colonIdx === -1) continue;

    // Find end of alternate expression
    depthP = 0;
    depthB = 0;
    depthBr = 0;
    let altEnd = masked.length;
    let lastNonWsChar = ':';
    for (let i = colonIdx + 1; i < masked.length; i += 1) {
      const c = masked[i];
      if (c === '(') {
        depthP += 1;
        lastNonWsChar = c;
      } else if (c === ')') {
        if (depthP === 0) {
          altEnd = i;
          break;
        }
        depthP -= 1;
        lastNonWsChar = c;
      } else if (c === '{') {
        depthB += 1;
        lastNonWsChar = c;
      } else if (c === '}') {
        if (depthB === 0) {
          altEnd = i;
          break;
        }
        depthB -= 1;
        lastNonWsChar = c;
      } else if (c === '[') {
        depthBr += 1;
        lastNonWsChar = c;
      } else if (c === ']') {
        if (depthBr === 0) {
          altEnd = i;
          break;
        }
        depthBr -= 1;
        lastNonWsChar = c;
      } else if (depthP === 0 && depthB === 0 && depthBr === 0) {
        if (c === ';' || c === ',') {
          altEnd = i;
          break;
        }
        if (c === '\n') {
          const nextNonWs = skipWhitespace(masked, i + 1);
          const nextCh = masked[nextNonWs] ?? '';
          const prevContinues = /[?:+\-*/%&|=,.(\[{!~^<>]/.test(lastNonWsChar);
          const nextContinues =
            nextCh === '.' ||
            nextCh === '?' ||
            nextCh === ':' ||
            nextCh === '+' ||
            nextCh === '-' ||
            nextCh === '*' ||
            nextCh === '/' ||
            nextCh === '%' ||
            nextCh === '&' ||
            nextCh === '|' ||
            nextCh === '=' ||
            nextCh === '<' ||
            nextCh === '>';
          if (!prevContinues && !nextContinues) {
            altEnd = i;
            break;
          }
          continue;
        }
        if (!/\s/.test(c)) {
          lastNonWsChar = c;
        }
      } else if (!/\s/.test(c)) {
        lastNonWsChar = c;
      }
    }

    const prop = tm[2];
    const condMeansBdm = prop === 'isStandalone' ? negated : !negated;
    branchSpans.push({
      role: condMeansBdm ? 'bdm' : 'standalone',
      start: qIdx + 1,
      end: colonIdx,
    });
    branchSpans.push({
      role: condMeansBdm ? 'standalone' : 'bdm',
      start: colonIdx + 1,
      end: altEnd,
    });
    dualBlockCount += 1;
  }

  // 3. Scan all Host-Only and Standalone-Only API usages against branch spans
  // Length-preserving normalizer (CDK-R43-04): preserves exact character offsets
  // so branchSpans and masked[start] checks align 1:1 with stripped source.
  const padSameLen = (replacement: string, origLen: number): string =>
    replacement.length <= origLen ? replacement.padEnd(origLen, ' ') : replacement;
  const decodeEscapesInLiteral = (litBody: string): string =>
    litBody
      .replace(/\\\r?\n/g, '')
      .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, h) => {
        const cp = parseInt(h, 16);
        return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const foldConcatForBracket = (src: string): string => {
    let cur = src.replace(/(['"`])((?:\\.|[^'"`\\\r\n])*)\1/g, (full, q: string, body: string) => {
      if (!body.includes('\\')) return full;
      const decoded = decodeEscapesInLiteral(body);
      return padSameLen(`${q}${decoded}${q}`, full.length);
    });
    for (let pass = 0; pass < 32; pass += 1) {
      let nxt = cur.replace(/`([^`\r\n]*)\$\{\s*(['"`])([^'"`\r\n]*)\2\s*\}([^`\r\n]*)`/g, (full, a: string, _q: string, b: string, c: string) =>
        padSameLen(`\`${a}${b}${c}\``, full.length)
      );
      nxt = nxt.replace(/(['"`])([^'"`\r\n]*)\1\s*\+\s*(['"`])([^'"`\r\n]*)\3/g, (full, _q1: string, a: string, _q2: string, b: string) =>
        padSameLen(`'${a}${b}'`, full.length)
      );
      if (nxt === cur) break;
      cur = nxt;
    }
    return cur;
  };
  const normStripped = foldConcatForBracket(stripped);
  const hostDotDirect = scanApiMatches(masked, HOST_API_PATTERNS);
  const hostBracketDirect = scanApiMatches(stripped, HOST_BRACKET_PATTERNS).filter((m) => masked[m.start] !== ' ');
  const hostSeenStarts = new Set<number>([...hostDotDirect.map((m) => m.start), ...hostBracketDirect.map((m) => m.start)]);
  const hostBracketNorm = normStripped !== stripped
    ? [
        ...scanApiMatches(normStripped, HOST_BRACKET_PATTERNS),
        ...scanApiMatches(normStripped, HOST_API_PATTERNS),
      ].filter((nm) => masked[nm.start] !== ' ' && !hostSeenStarts.has(nm.start))
    : [];
  const hostMatches = [
    ...hostDotDirect,
    ...hostBracketDirect,
    ...hostBracketNorm,
  ];
  const nodeDotDirect = scanApiMatches(masked, STANDALONE_ONLY_PATTERNS);
  const nodeBracketDirect = scanApiMatches(stripped, STANDALONE_BRACKET_PATTERNS).filter((m) => masked[m.start] !== ' ');
  const nodeSeenStarts = new Set<number>([...nodeDotDirect.map((m) => m.start), ...nodeBracketDirect.map((m) => m.start)]);
  const nodeBracketNorm = normStripped !== stripped
    ? [
        ...scanApiMatches(normStripped, STANDALONE_BRACKET_PATTERNS),
        ...scanApiMatches(normStripped, STANDALONE_ONLY_PATTERNS),
      ].filter((nm) => masked[nm.start] !== ' ' && !nodeSeenStarts.has(nm.start))
    : [];
  const nodeMatches = [
    ...nodeDotDirect,
    ...nodeBracketDirect,
    ...nodeBracketNorm,
  ];

  const hostApisUsed = Array.from(new Set(hostMatches.map((m) => m.api)));
  const nodeApisUsed = Array.from(new Set(nodeMatches.map((m) => m.api)));

  for (const hm of hostMatches) {
    const span = findEnclosingSpan(hm.start, branchSpans);
    if (!span) {
      violations.push({
        api: hm.api,
        category: hm.category,
        kind: 'unbranched-host-api',
        message: `${HOST_ONLY_API_LABELS_KO[hm.category]} 호스트 API(${hm.api})는 단일 코드로 직접 호출할 수 없습니다. codock.dual({ bdm: async () => ..., standalone: async () => ... | 'unsupported' })로 BDM용과 Standalone용 2갈래 함수로 나눠 작성하세요.`,
      });
    } else if (span.role === 'standalone') {
      violations.push({
        api: hm.api,
        category: hm.category,
        kind: 'host-api-in-standalone',
        message: `Bo-dock 호스트 전용 API(${hm.api})가 Standalone 분기 내부에 있습니다. BDM 분기로 옮기고 Standalone 분기에는 대체/Node.js 코드 또는 'unsupported' 팝업을 지정하세요.`,
      });
    }
  }

  for (const nm of nodeMatches) {
    const span = findEnclosingSpan(nm.start, branchSpans);
    if (!span) {
      violations.push({
        api: nm.api,
        category: nm.category,
        kind: 'unbranched-node-api',
        message: `Node.js 전용 API(${nm.api})는 Bo-dock BDM에서 실행할 수 없습니다. 공통 BDM/Standalone 코드에서는 codock.dual({ bdm: ..., standalone: ... })의 standalone 분기 안에 작성하세요.`,
      });
    } else if (span.role === 'bdm') {
      violations.push({
        api: nm.api,
        category: nm.category,
        kind: 'node-api-in-bdm',
        message: `Node.js 전용 API(${nm.api})는 BDM 분기 내부에서 사용할 수 없습니다. standalone 분기로 이동하세요.`,
      });
    }
  }

  const compliant = violations.length === 0;
  const mode: DualRuntimeReport['mode'] = !compliant
    ? 'violation'
    : hostApisUsed.length === 0 && nodeApisUsed.length === 0
      ? 'unified-common'
      : 'dual-branched';

  let summaryKo: string;
  if (mode === 'unified-common') {
    summaryKo = '단일 공통 코드 — Bo-dock BDM과 Standalone 앱 양쪽 모두에서 그대로 실행됩니다.';
  } else if (mode === 'dual-branched') {
    summaryKo = `2갈래 분기 준수 (${dualBlockCount}개 분기) — 호스트/Node API가 BDM용·Standalone용으로 안전하게 분리되어 양쪽 모두 실행됩니다.`;
  } else {
    const first = violations[0];
    summaryKo =
      violations.length === 1
        ? first.message
        : `호스트/전용 API 2갈래 분기 위반 ${violations.length}건: ${first.message}`;
  }

  return {
    compliant,
    mode,
    hostApisUsed,
    nodeApisUsed,
    dualBlockCount,
    violations,
    summaryKo,
  };
}

/**
 * Generates a copyable 2-branch `codock.dual(...)` snippet for user guidance.
 */
export function buildDualBranchTemplateSnippet(featureLabel = '학교 정보 조회'): string {
  return [
    `const result = await codock.dual({`,
    `  feature: ${JSON.stringify(featureLabel)},`,
    `  bdm: async () => {`,
    `    // Bo-dock BDM 호스트 API 사용`,
    `    return await codock.school.getProfile();`,
    `  },`,
    `  standalone: 'unsupported', // 또는 async () => { /* 대체 API / codock.node.* */ }`,
    `});`,
  ].join('\n');
}
