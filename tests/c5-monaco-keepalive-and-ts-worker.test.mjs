import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  transpileCodockTsAsync,
  registerExternalTsTranspiler,
  getExternalTsTranspiler,
} from '../dist-electron/sdk/ts-transpiler-browser.js';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('C-5: Monaco keep-alive on mode switch & TS worker transpile delegation', () => {
  afterEach(() => {
    registerExternalTsTranspiler(null);
  });

  it('delegates transpileCodockTsAsync to registered external transpiler and skips empty input', async () => {
    const calls = [];
    registerExternalTsTranspiler(async (code) => {
      calls.push(code);
      return `/* worker */ ${code.replace(': number', '')}`;
    });
    assert.ok(getExternalTsTranspiler() !== null);

    const emptyOut = await transpileCodockTsAsync('   \n  ');
    assert.equal(emptyOut, '');
    assert.equal(calls.length, 0);

    const out = await transpileCodockTsAsync('const x: number = 42;');
    assert.equal(calls.length, 1);
    assert.equal(out, '/* worker */ const x = 42;');
  });

  it('falls back cleanly to typescript transpileModule when external transpiler returns null or throws', async () => {
    registerExternalTsTranspiler(async () => null);
    const outNull = await transpileCodockTsAsync('const greeting: string = "codock";');
    assert.ok(outNull.includes('const greeting = "codock";'));
    assert.ok(!outNull.includes(': string'));

    registerExternalTsTranspiler(async () => {
      throw new Error('worker crashed');
    });
    const outThrow = await transpileCodockTsAsync('const count: number = 7;');
    assert.ok(outThrow.includes('const count = 7;'));
    assert.ok(!outThrow.includes(': number'));
  });

  it('keeps CodeEditor mounted across mode switches in App.tsx after first code visit', () => {
    const appSrc = read('src/App.tsx');
    assert.ok(
      appSrc.includes("const [hasMountedCode, setHasMountedCode] = useState(mode === 'code')"),
      'App.tsx must defer initial CodeEditor mount until first code mode visit'
    );
    assert.ok(
      appSrc.includes('className="workspace-code-host"'),
      'App.tsx must wrap CodeEditor in a persistent workspace-code-host container'
    );
    assert.ok(
      appSrc.includes("display: mode === 'code' ? 'flex' : 'none'"),
      'App.tsx must toggle visibility via display instead of unmounting CodeEditor'
    );
    assert.ok(
      appSrc.includes("isActive={mode === 'code'}"),
      'App.tsx must pass isActive to CodeEditor for relayout on tab return'
    );
  });

  it('retains Monaco models via keepCurrentModel, relayouts on activation, and registers TS worker transpiler', () => {
    const editorSrc = read('src/editor/CodeEditor.tsx');
    assert.ok(
      editorSrc.includes('keepCurrentModel'),
      'CodeEditor.tsx must pass keepCurrentModel to Monaco <Editor />'
    );
    assert.ok(
      editorSrc.includes('path={modelPath}'),
      'CodeEditor.tsx must pass stable modelPath to Monaco <Editor />'
    );
    assert.ok(
      editorSrc.includes('registerMonacoTsWorkerTranspiler(monaco)'),
      'CodeEditor.tsx must register Monaco TS worker transpiler on mount'
    );
    assert.ok(
      editorSrc.includes('editorRef.current?.layout()'),
      'CodeEditor.tsx must trigger layout() when reactivated from display: none'
    );
    assert.ok(
      editorSrc.includes("uriStr.startsWith('codock://s') && !uriStr.startsWith(currentPrefix)"),
      'CodeEditor.tsx must dispose stale models from previous project sessions'
    );

    const setupSrc = read('src/editor/monacoSetup.ts');
    assert.ok(
      setupSrc.includes('registerExternalTsTranspiler'),
      'monacoSetup.ts must bridge Monaco TS worker to sdk/ts-transpiler-browser'
    );
    assert.ok(
      setupSrc.includes('getTypeScriptWorker') && setupSrc.includes('getEmitOutput'),
      'monacoSetup.ts must emit JS via Monaco TypeScript worker'
    );
  });
});
