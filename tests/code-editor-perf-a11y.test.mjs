import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const codeEditorSrc = fs.readFileSync(path.resolve('src/editor/CodeEditor.tsx'), 'utf8');

test('CodeEditor skips background autoDart and autoHtml transpilation when inactive or on another tab', () => {
  assert.match(
    codeEditorSrc,
    /const autoDart = useMemo\(\(\) => \{\s*if \(!isActive \|\| lang !== 'dart' \|\| isCustomDart\) return '';/,
    'autoDart should bail out when CodeEditor is inactive, on another tab, or using custom Dart'
  );
  assert.match(
    codeEditorSrc,
    /const autoHtml = useMemo\(\(\) => \{\s*if \(!isActive \|\| lang !== 'html' \|\| isCustomHtml\) return '';/,
    'autoHtml should bail out when CodeEditor is inactive, on another tab, or using custom HTML'
  );
});

test('CodeEditor tablist guards Korean IME composition and moves DOM focus on keyboard navigation', () => {
  assert.match(
    codeEditorSrc,
    /const handleTabKeyDown = \(e: React\.KeyboardEvent<HTMLDivElement>\) => \{\s*if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/,
    'handleTabKeyDown should guard IME composition events'
  );
  assert.match(
    codeEditorSrc,
    /tabRefs\.current\[nextLang\]\?\.focus\(\);/,
    'handleTabKeyDown should move DOM focus to the newly selected tab'
  );
  for (const key of ['typescript', 'dart', 'html', 'css', 'json']) {
    assert.ok(
      codeEditorSrc.includes(`tabRefs.current.${key} = el`),
      `tab button for ${key} should register its ref in tabRefs`
    );
  }
});

test('CodeEditor loading fallback message reflects MONACO_LOAD_TIMEOUT_MS instead of hardcoded 5초', () => {
  assert.ok(
    !codeEditorSrc.includes('5초 지연') && !codeEditorSrc.includes('5초 이상 지연'),
    'stale 5초 loading message should not remain in CodeEditor.tsx'
  );
  assert.match(
    codeEditorSrc,
    /\$\{MONACO_LOAD_TIMEOUT_MS \/ 1000\}초/,
    'loading message should derive seconds dynamically from MONACO_LOAD_TIMEOUT_MS'
  );
});
