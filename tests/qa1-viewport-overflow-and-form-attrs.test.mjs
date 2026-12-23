import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const figmaCss = fs.readFileSync(path.resolve('src/styles/figma-builder.css'), 'utf8');
const studioCss = fs.readFileSync(path.resolve('src/styles/studio.css'), 'utf8');

function walkTsxFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** Extract JSX opening tags for input/select/textarea while respecting nested `{...}` braces. */
function extractFormFieldTags(text) {
  const results = [];
  const startRe = /<(input|select|textarea)\b/g;
  let m;
  while ((m = startRe.exec(text)) !== null) {
    const tag = m[1];
    let i = m.index + m[0].length;
    let braceDepth = 0;
    let inQuote = null;
    while (i < text.length) {
      const ch = text[i];
      if (inQuote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        inQuote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === '>' && braceDepth === 0) {
        results.push({
          tag,
          index: m.index,
          attrs: text.slice(m.index + m[0].length, i),
        });
        break;
      }
      i += 1;
    }
  }
  return results;
}

test('figma-builder.css wraps .fb-toolbar, .fb-toolbar-group, and .fb-segmented without horizontal overflow', () => {
  const toolbarBlock = figmaCss.match(/\.fb-toolbar\s*\{[\s\S]*?\}/);
  assert.ok(toolbarBlock, '.fb-toolbar rule must exist');
  assert.match(toolbarBlock[0], /flex-wrap:\s*wrap;/);
  assert.match(toolbarBlock[0], /height:\s*auto;/);
  assert.match(toolbarBlock[0], /overflow-x:\s*hidden;/);

  const groupBlock = figmaCss.match(/\.fb-toolbar-group\s*\{[\s\S]*?\}/);
  assert.ok(groupBlock, '.fb-toolbar-group rule must exist');
  assert.match(groupBlock[0], /flex-wrap:\s*wrap;/);
  assert.match(groupBlock[0], /max-width:\s*100%;/);

  const segBlock = figmaCss.match(/\.fb-segmented\s*\{[\s\S]*?\}/);
  assert.ok(segBlock, '.fb-segmented rule must exist');
  assert.match(segBlock[0], /flex-wrap:\s*wrap;/);
  assert.match(segBlock[0], /max-width:\s*100%;/);
});

test('studio.css wraps .preview-viewport-bar cleanly on narrow panes', () => {
  const barBlock = studioCss.match(/\.preview-viewport-bar\s*\{[\s\S]*?\}/);
  assert.ok(barBlock, '.preview-viewport-bar rule must exist');
  assert.match(barBlock[0], /flex-wrap:\s*wrap;/);
  assert.match(barBlock[0], /max-width:\s*100%;/);
});

test('all form fields across src/builder, src/editor, and src/panels have id or name attributes', () => {
  const targetDirs = ['src/builder', 'src/editor', 'src/panels'];
  const missing = [];

  for (const dir of targetDirs) {
    for (const file of walkTsxFiles(path.resolve(dir))) {
      const text = fs.readFileSync(file, 'utf8');
      for (const { tag, index, attrs } of extractFormFieldTags(text)) {
        const hasId = /\bid\s*=/.test(attrs);
        const hasName = /\bname\s*=/.test(attrs);
        if (!hasId && !hasName) {
          const line = text.slice(0, index).split('\n').length;
          missing.push(`${path.relative(process.cwd(), file)}:${line} <${tag}>`);
        }
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Form fields missing id or name attribute:\n${missing.join('\n')}`
  );
});
