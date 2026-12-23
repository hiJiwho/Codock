import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('QA-06: Local Monaco bundling & strict Electron CSP guard', () => {
  it('declares monaco-editor directly in package.json dependencies', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.ok(
      pkg.dependencies && typeof pkg.dependencies['monaco-editor'] === 'string',
      'monaco-editor must be a direct dependency in package.json'
    );
    assert.ok(
      pkg.dependencies['@monaco-editor/react'],
      '@monaco-editor/react must remain in package.json dependencies'
    );
  });

  it('configures loader.config({ monaco }) and local Vite workers without any CDN URL', () => {
    const setupSrc = read('src/editor/monacoSetup.ts');

    assert.match(setupSrc, /import\s+\{\s*loader\s*\}\s+from\s+['"]@monaco-editor\/react['"]/);
    assert.match(setupSrc, /import\s+\*\s+as\s+monaco\s+from\s+['"]monaco-editor(?:\/editor\/editor\.api|\/esm\/vs\/editor\/editor\.api)?['"]/);
    assert.match(setupSrc, /loader\.config\(\{\s*monaco\s*\}\)/);
    assert.match(setupSrc, /MonacoEnvironment\s*=/);
    assert.match(setupSrc, /getWorker\s*\(/);

    for (const workerName of [
      'editor.worker?worker',
      'json.worker?worker',
      'css.worker?worker',
      'html.worker?worker',
      'ts.worker?worker',
    ]) {
      assert.ok(
        setupSrc.includes(workerName),
        `monacoSetup.ts must import local Vite worker: ${workerName}`
      );
    }

    assert.doesNotMatch(setupSrc, /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
  });

  it('keeps Vite worker format configured and zero CDN URLs in src/editor', () => {
    const viteSrc = read('vite.config.ts');
    assert.match(viteSrc, /worker:\s*\{[\s\S]*?format:\s*['"]es['"]/);
    assert.doesNotMatch(viteSrc, /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);

    const editorDir = path.join(ROOT, 'src/editor');
    for (const file of fs.readdirSync(editorDir)) {
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(file)) continue;
      const content = fs.readFileSync(path.join(editorDir, file), 'utf8');
      assert.doesNotMatch(
        content,
        /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i,
        `src/editor/${file} must not reference any external CDN`
      );
    }
  });

  it('imports monacoSetup in CodeEditor.tsx and prevents infinite retry spinner with error feedback', () => {
    const editorSrc = read('src/editor/CodeEditor.tsx');

    const setupIdx = editorSrc.indexOf("import './monacoSetup'");
    const reactEditorIdx = editorSrc.indexOf("from '@monaco-editor/react'");
    assert.ok(setupIdx !== -1, "CodeEditor.tsx must import './monacoSetup'");
    assert.ok(
      setupIdx < reactEditorIdx,
      "CodeEditor.tsx must import './monacoSetup' before '@monaco-editor/react'"
    );

    assert.match(editorSrc, /const \[monacoError,\s*setMonacoError\] = useState/);
    assert.match(editorSrc, /const \[isRetrying,\s*setIsRetrying\] = useState/);
    assert.match(editorSrc, /disabled=\{isRetrying\}/);
    assert.match(editorSrc, /aria-busy=\{isRetrying\}/);
    assert.match(editorSrc, /setIsRetrying\(false\)/);
    assert.match(editorSrc, /setMonacoError\(/);
    assert.match(editorSrc, /다시 시도 중\.\.\./);
  });

  it('preserves strict Electron CSP without allowing external CDNs', () => {
    const mainSrc = read('electron/main.ts');
    const cspMatch = mainSrc.match(/const CSP\s*=\s*([\s\S]*?);\r?\n/);
    assert.ok(cspMatch, 'electron/main.ts must define strict CSP');
    const cspBlock = cspMatch[1];

    assert.match(cspBlock, /default-src 'self'/);
    assert.match(cspBlock, /worker-src 'self' blob:/);
    assert.doesNotMatch(cspBlock, /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|https:\*/i);
  });

  it('emits local Monaco worker bundles in dist/assets when web build output exists', () => {
    const assetsDir = path.join(ROOT, 'dist/assets');
    if (!fs.existsSync(assetsDir)) return;

    const files = fs.readdirSync(assetsDir);
    for (const prefix of [
      'editor.worker-',
      'json.worker-',
      'css.worker-',
      'html.worker-',
      'ts.worker-',
      'codicon-',
      'vendor-monaco-',
    ]) {
      assert.ok(
        files.some((f) => f.startsWith(prefix)),
        `dist/assets must include locally bundled asset matching ${prefix}*`
      );
    }
  });
});
