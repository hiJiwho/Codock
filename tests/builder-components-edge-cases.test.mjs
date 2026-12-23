import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const COMPONENTS_PATH = path.resolve('src/builder/components/index.tsx');
const src = fs.readFileSync(COMPONENTS_PATH, 'utf8');

function extractExportedFunction(source, fnName) {
  const start = source.indexOf(`export function ${fnName}(`);
  assert.notEqual(start, -1, `${fnName} must be exported in src/builder/components/index.tsx`);
  let depth = 0;
  let bodyStart = -1;
  let end = -1;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      if (bodyStart === -1) bodyStart = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && bodyStart !== -1) {
        end = i + 1;
        break;
      }
    }
  }
  assert.notEqual(end, -1, `Could not parse body of ${fnName}`);
  const rawFn = source.slice(start, end);
  // Strip TypeScript type annotations for simple pure helper evaluation
  const jsFn = rawFn
    .replace(/^export\s+/, '')
    .replace(/\(([^)]*)\)\s*:\s*[^\{]+\{/, (_, params) => {
      const cleaned = params
        .split(',')
        .map((p) => p.replace(/\??\s*:\s*[^=,]+/, '').trim())
        .join(', ');
      return `(${cleaned}) {`;
    });
  return new Function(`${jsFn}; return ${fnName};`)();
}

test('toSafeCssBgUrl escapes quotes, backslashes, and strips newlines', () => {
  const toSafeCssBgUrl = extractExportedFunction(src, 'toSafeCssBgUrl');
  assert.equal(toSafeCssBgUrl(undefined), undefined);
  assert.equal(toSafeCssBgUrl(''), undefined);
  assert.equal(
    toSafeCssBgUrl('https://example.com/a"b\\c\n.png'),
    'url("https://example.com/a\\"b\\\\c.png")',
  );
  assert.equal(
    src.includes('url("${resolvedBgImage}")'),
    false,
    'Raw unescaped url("${resolvedBgImage}") must not remain in builder components',
  );
  const helperUsages = src.match(/backgroundImage:\s*toSafeCssBgUrl\(resolvedBgImage\)/g) ?? [];
  assert.equal(helperUsages.length, 3, 'PageContainer, CardBox, and CodockButton must use toSafeCssBgUrl');
});

test('CodockText preserves newlines with whiteSpace pre-line', () => {
  const textIdx = src.indexOf('export const CodockText:');
  const buttonIdx = src.indexOf('export const CodockButton:');
  assert.ok(textIdx !== -1 && buttonIdx > textIdx);
  const block = src.slice(textIdx, buttonIdx);
  assert.match(block, /whiteSpace:\s*'pre-line'/);
});

test('parseSelectOptionItems guards non-string inputs and CodockSelect uses index-prefixed keys', () => {
  const parseSelectOptionItems = extractExportedFunction(src, 'parseSelectOptionItems');
  assert.deepEqual(parseSelectOptionItems('A, B, A, '), ['A', 'B', 'A']);
  assert.deepEqual(parseSelectOptionItems(undefined), []);
  assert.deepEqual(parseSelectOptionItems(null), []);
  assert.deepEqual(parseSelectOptionItems(123), ['123']);

  const selectIdx = src.indexOf('export const CodockSelect:');
  const statIdx = src.indexOf('export const CodockStat:');
  assert.ok(selectIdx !== -1 && statIdx > selectIdx);
  const block = src.slice(selectIdx, statIdx);
  assert.match(block, /parseSelectOptionItems\(options\)/);
  assert.match(block, /key=\{`\$\{idx\}-\$\{o\}`\}\s+value=\{o\}/);
  assert.match(block, /aria-label=\{compId\s*\|\|\s*'드롭다운'\}/);
});

test('clampProgressPercent guards NaN/Infinity/out-of-range and CodockProgress exposes ARIA progressbar', () => {
  const clampProgressPercent = extractExportedFunction(src, 'clampProgressPercent');
  assert.equal(clampProgressPercent(65), 65);
  assert.equal(clampProgressPercent(-10), 0);
  assert.equal(clampProgressPercent(250), 100);
  assert.equal(clampProgressPercent(Number.NaN), 0);
  assert.equal(clampProgressPercent(undefined), 0);
  assert.equal(clampProgressPercent('abc'), 0);
  assert.equal(clampProgressPercent(Number.POSITIVE_INFINITY), 0);

  const progressIdx = src.indexOf('export const CodockProgress:');
  const resolverIdx = src.indexOf('export const CODOCK_CRAFT_RESOLVER');
  assert.ok(progressIdx !== -1 && resolverIdx > progressIdx);
  const block = src.slice(progressIdx, resolverIdx);
  assert.match(block, /clampProgressPercent\(value\)/);
  assert.match(block, /role="progressbar"/);
  assert.match(block, /aria-valuenow=\{pct\}/);
  assert.match(block, /aria-valuemin=\{0\}/);
  assert.match(block, /aria-valuemax=\{100\}/);
  assert.match(block, /aria-label=\{label\}/);
});

test('CodockInput and CodockTextarea expose accessible aria-label attributes', () => {
  const inputIdx = src.indexOf('export const CodockInput:');
  const textareaIdx = src.indexOf('export const CodockTextarea:');
  const selectIdx = src.indexOf('export const CodockSelect:');
  assert.ok(inputIdx !== -1 && textareaIdx > inputIdx && selectIdx > textareaIdx);

  const inputBlock = src.slice(inputIdx, textareaIdx);
  assert.match(inputBlock, /aria-label=\{placeholder\s*\|\|\s*compId\s*\|\|\s*'입력창'\}/);

  const textareaBlock = src.slice(textareaIdx, selectIdx);
  assert.match(textareaBlock, /aria-label=\{placeholder\s*\|\|\s*compId\s*\|\|\s*'메모장'\}/);
});
