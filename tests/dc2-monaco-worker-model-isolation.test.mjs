import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const monacoSetupSrc = fs.readFileSync(path.resolve('src/editor/monacoSetup.ts'), 'utf8');

function loadCreateMonacoTsWorkerTranspiler() {
  // Extract only the pure createMonacoTsWorkerTranspiler implementation without Vite ?worker imports
  const start = monacoSetupSrc.indexOf('const MONACO_TRANSPILE_SCRATCH_PREFIX');
  const end = monacoSetupSrc.indexOf('export function registerMonacoTsWorkerTranspiler');
  assert.ok(start > -1 && end > start, 'createMonacoTsWorkerTranspiler slice must exist');
  const slice =
    'type ExternalTsTranspiler = (tsCode: string) => Promise<string | null>;\n' +
    monacoSetupSrc.slice(start, end);
  const transpiled = ts.transpileModule(slice, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => {
    throw new Error('unexpected require');
  }, mod);
  return mod.exports.createMonacoTsWorkerTranspiler;
}

const createMonacoTsWorkerTranspiler = loadCreateMonacoTsWorkerTranspiler();

test('D-C2: timed-out getEmitOutput never cross-contaminates subsequent requests and disposes per-request models cleanly', async () => {
  const models = new Map();
  const createdUris = [];
  const disposedUris = [];
  let setValueCalls = 0;

  let releaseSlowEmit;
  const slowEmitGate = new Promise((resolve) => {
    releaseSlowEmit = resolve;
  });

  const mockMonaco = {
    Uri: {
      parse: (value) => ({ toString: () => value }),
    },
    editor: {
      getModel: (uri) => models.get(uri.toString()) ?? null,
      createModel: (value, _lang, uri) => {
        const key = uri.toString();
        createdUris.push(key);
        const m = {
          value,
          setValue(v) {
            setValueCalls += 1;
            this.value = v;
          },
          dispose() {
            models.delete(key);
            disposedUris.push(key);
          },
        };
        models.set(key, m);
        return m;
      },
    },
    languages: {
      typescript: {
        getTypeScriptWorker: async () => async () => ({
          getEmitOutput: async (fileName) => {
            const snap = models.get(fileName);
            if (snap?.value.includes('SLOW_REQ_1')) {
              await slowEmitGate;
              // Read model value AFTER slow wait: must still hold SLOW_REQ_1, not FAST_REQ_2
              return {
                emitSkipped: false,
                outputFiles: [{ name: `${fileName}.js`, text: `/*out:${snap.value}*/` }],
              };
            }
            return {
              emitSkipped: false,
              outputFiles: [{ name: `${fileName}.js`, text: `/*out:${snap?.value ?? 'MISSING'}*/` }],
            };
          },
        }),
      },
    },
  };

  const transpiler = createMonacoTsWorkerTranspiler(mockMonaco, 30);

  // Request 1 times out at 30ms while worker is still busy
  const r1 = await transpiler('const a = "SLOW_REQ_1";');
  assert.equal(r1, null, 'timed-out request should return null for fallback');
  assert.equal(models.size, 1, 'timed-out model remains alive until worker finishes reading it');

  // Request 2 runs immediately on its own isolated model URI
  const r2 = await transpiler('const b = "FAST_REQ_2";');
  assert.equal(r2, '/*out:const b = "FAST_REQ_2";*/');
  assert.equal(setValueCalls, 0, 'subsequent request must not overwrite prior request model via setValue');
  assert.equal(createdUris.length, 2);
  assert.notEqual(createdUris[0], createdUris[1], 'each request must allocate a distinct scratch URI');

  // Once slow Request 1 finishes, its model is also disposed cleanly (zero leak)
  releaseSlowEmit();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(models.size, 0, 'all per-request scratch models must be disposed after settling');
  assert.equal(disposedUris.length, 2);
});
