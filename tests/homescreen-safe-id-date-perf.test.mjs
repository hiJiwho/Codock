import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');

test('HomeScreen sanitizeHomeProjectId avoids reserved sys-/mod- Store PR prefixes and handles Korean-only names', () => {
  assert.match(src, /export function sanitizeHomeProjectId\(rawName: string\): string/);
  assert.match(src, /if \(\/\^\(sys\|mod\)\(-\|\$\)\/\.test\(base\)\) \{\s*return `app-\$\{base\}`;\s*\}/);
  assert.match(src, /const safeId = useMemo\(\(\) => sanitizeHomeProjectId\(name\), \[name\]\);/);
});

test('HomeScreen guards invalid timestamps in localDraft.savedAt and Drive file.modifiedTime', () => {
  assert.match(src, /function formatSafeKoDateTime\(value: number \| string \| null \| undefined\): string \| null/);
  assert.match(src, /if \(!Number\.isFinite\(d\.getTime\(\)\)\) return null;/);
  assert.match(src, /formatSafeKoDateTime\(localDraft\.savedAt\)/);
  assert.match(src, /formatSafeKoDateTime\(file\.modifiedTime\) \?\? file\.name/);
});

test('HomeScreen memoizes electronOnlyTemplateIds and links disabled branch card notice via aria-describedby', () => {
  assert.match(src, /const electronOnlyTemplateIds = useMemo\(/);
  assert.match(src, /const isElectronOnly = electronOnlyTemplateIds\.has\(tpl\.id\);/);
  assert.match(src, /aria-describedby=\{disabledReason \? `codock-home-branch-\$\{card\.id\}-notice` : undefined\}/);
  assert.match(src, /id=\{`codock-home-branch-\$\{card\.id\}-notice`\}/);
});
