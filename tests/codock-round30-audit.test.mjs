import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 30 blocks, editor, monaco & blockly-entry CSS regressions', () => {
  it('CDK-R30-01: setCodockCompIdOptions safely resets on non-array input', () => {
    const src = readTextLf('src/logic/codockBlocks.ts');
    const fnIdx = src.indexOf('export function setCodockCompIdOptions(');
    assert.ok(fnIdx > -1);
    const slice = src.slice(fnIdx, fnIdx + 260);
    assert.ok(slice.includes('if (!Array.isArray(entries))'));
    assert.ok(slice.includes('dynamicCompIdOptions = [...DEFAULT_COMP_ID_OPTIONS];'));
  });

  it('CDK-R30-02: codock_npm_import rejects traversal, leading slash, and leading dash package names', () => {
    const src = readTextLf('src/logic/codockBlocks.ts');
    const idx = src.indexOf("javascriptGenerator.forBlock['codock_npm_import']");
    assert.ok(idx > -1);
    const slice = src.slice(idx, idx + 520);
    assert.ok(slice.includes("rawPkg.includes('..')"));
    assert.ok(
      slice.includes("rawPkg.startsWith('/')") ||
      /\^\(\?:@\[a-z0-9/.test(slice) ||
      slice.includes('NPM_PKG_RE')
    );
    assert.ok(
      slice.includes("rawPkg.startsWith('-')") ||
      /\^\(\?:@\[a-z0-9/.test(slice) ||
      slice.includes('NPM_PKG_RE')
    );
    assert.ok(slice.includes("? 'dayjs' : rawPkg"));
  });

  it('CDK-R30-03: CodeEditor chip copy button safely guards writeText and catch optional chaining', () => {
    const src = readTextLf('src/editor/CodeEditor.tsx');
    assert.ok(
      src.includes('navigator.clipboard?.writeText?.(c.compId)?.catch?.(() => {})'),
      'expected fully guarded optional chaining on clipboard writeText and catch',
    );
  });

  it('CDK-R30-04: createMonacoTsWorkerTranspiler normalizes non-positive/non-finite timeoutMs', async () => {
    const src = readTextLf('src/editor/monacoSetup.ts');
    const startIdx = src.indexOf('const MONACO_TRANSPILE_SCRATCH_PREFIX');
    const endIdx = src.indexOf('export function registerMonacoTsWorkerTranspiler');
    assert.ok(startIdx > -1 && endIdx > startIdx);
    const snippet = src
      .slice(startIdx, endIdx)
      .replace('const MONACO_TRANSPILE_TIMEOUT_MS =', 'export const MONACO_TRANSPILE_TIMEOUT_MS =');
    const transpiled = ts.transpileModule(
      `${snippet}\n`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
    ).outputText;
    const mod = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);

    const seenDelays = [];
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => {
      seenDelays.push(ms);
      return origSetTimeout(fn, 1, ...args);
    };
    globalThis.clearTimeout = (id) => origClearTimeout(id);
    try {
      const fakeMonaco = {
        Uri: { parse: (s) => ({ toString: () => s }) },
        editor: {
          createModel: () => ({ dispose() {} }),
          getModel: () => null,
        },
        languages: {
          typescript: {
            getTypeScriptWorker: async () => async () => ({
              getEmitOutput: async () => ({ outputFiles: [{ name: 'out.js', text: 'const x = 1;' }] }),
            }),
          },
        },
      };
      for (const badTimeout of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
        const transpiler = mod.createMonacoTsWorkerTranspiler(fakeMonaco, badTimeout);
        const out = await transpiler('const x = 1;');
        assert.equal(out, 'const x = 1;');
      }
      assert.deepEqual(seenDelays, [
        mod.MONACO_TRANSPILE_TIMEOUT_MS,
        mod.MONACO_TRANSPILE_TIMEOUT_MS,
        mod.MONACO_TRANSPILE_TIMEOUT_MS,
        mod.MONACO_TRANSPILE_TIMEOUT_MS,
      ]);
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });

  it('CDK-R30-05: blockly-entry.css reduced-motion covers chips, history button, category rows/dots, and zoom controls', () => {
    const css = readTextLf('src/styles/blockly-entry.css');
    const rmIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(rmIdx > -1);
    const block = css.slice(rmIdx, rmIdx + 420);
    for (const sel of [
      '.codock-blockly-comp-chip,',
      '.codock-blockly-comp-chip:hover,',
      '.codock-blockly-history-btn,',
      '.codock-blockly-canvas .codock-entry-cat-row,',
      '.codock-blockly-canvas .codock-entry-cat-dot,',
      '.codock-blockly-canvas .blocklyZoom > image,',
      '.codock-blockly-canvas .blocklyZoom > svg',
    ]) {
      assert.ok(block.includes(sel), `missing reduced-motion selector: ${sel}`);
    }
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});
