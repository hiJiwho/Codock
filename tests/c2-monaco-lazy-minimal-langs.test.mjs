import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MONACO_SETUP_SRC = fs.readFileSync(path.join(ROOT, 'src/editor/monacoSetup.ts'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

describe('C-2: Monaco minimal language registration & React.lazy boot splitting', () => {
  it('imports monaco-editor/editor/editor.api instead of full 81-language barrel and registers only needed languages', () => {
    assert.doesNotMatch(
      MONACO_SETUP_SRC,
      /import\s+\*\s+as\s+monaco\s+from\s+['"]monaco-editor['"]/,
      'monacoSetup.ts must not statically import the full 81-language monaco-editor barrel'
    );
    assert.match(
      MONACO_SETUP_SRC,
      /import\s+\*\s+as\s+monaco\s+from\s+['"]monaco-editor\/editor\/editor\.api['"]/,
      'monacoSetup.ts must import editor.api directly'
    );
    for (const contrib of [
      'monaco-editor/language/typescript/monaco.contribution',
      'monaco-editor/language/json/monaco.contribution',
      'monaco-editor/language/css/monaco.contribution',
      'monaco-editor/language/html/monaco.contribution',
    ]) {
      assert.ok(MONACO_SETUP_SRC.includes(contrib), `monacoSetup.ts must register ${contrib}`);
    }
  });

  it('lazy-loads CodeEditor, BlocklyWorkspace, CraftCanvas, and ExportModal with Suspense in App.tsx', () => {
    for (const [name, rel] of [
      ['CraftCanvas', './builder/CraftCanvas'],
      ['BlocklyWorkspace', './logic/BlocklyWorkspace'],
      ['CodeEditor', './editor/CodeEditor'],
      ['ExportModal', './panels/ExportModal'],
    ]) {
      assert.doesNotMatch(
        APP_SRC,
        new RegExp(`import\\s+\\{[^}]*\\b${name}\\b[^}]*\\}\\s+from\\s+['"]${rel.replace('.', '\\.')}['"]`),
        `App.tsx must not statically import ${name}`
      );
      assert.ok(
        APP_SRC.includes(`import('${rel}')`),
        `App.tsx must dynamically lazy-load ${name} from ${rel}`
      );
    }
    assert.ok(APP_SRC.includes('<Suspense'), 'App.tsx must wrap lazy studio components in <Suspense>');
  });

  it('does not include vendor-monaco in initial dist/index.html entry or modulepreload links', () => {
    const distIndexPath = path.join(ROOT, 'dist/index.html');
    if (!fs.existsSync(distIndexPath)) return;
    const html = fs.readFileSync(distIndexPath, 'utf8');
    assert.doesNotMatch(
      html,
      /vendor-monaco/,
      'dist/index.html must not eagerly load or modulepreload vendor-monaco on initial boot'
    );
  });
});
