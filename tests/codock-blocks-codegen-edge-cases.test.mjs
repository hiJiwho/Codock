import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const Blockly = require('blockly');
const { javascriptGenerator } = require('blockly/javascript');

function loadCodockBlocksModule() {
  const srcPath = path.resolve('src/logic/codockBlocks.ts');
  const source = fs.readFileSync(srcPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn(require, mod.exports, mod);
  return mod.exports;
}

const { registerCodockBlocks, setCodockCompIdOptions } = loadCodockBlocksModule();
registerCodockBlocks();

describe('codockBlocks codegen timing & compId edge-case guards', () => {
  it('emits await codock.delay(0) when MS is 0 instead of falling back to 1000', () => {
    const ws = new Blockly.Workspace();
    try {
      const block = ws.newBlock('codock_delay');
      block.setFieldValue(0, 'MS');
      const code = javascriptGenerator.workspaceToCode(ws);
      assert.match(code, /await codock\.delay\(0\);/);
    } finally {
      ws.dispose();
    }
  });

  it('clamps codock_interval below 100ms to 100ms and guards NaN/empty values', () => {
    const ws = new Blockly.Workspace();
    try {
      const block = ws.newBlock('codock_interval');
      block.setFieldValue(10, 'MS');
      const code = javascriptGenerator.workspaceToCode(ws);
      assert.match(code, /setInterval\(async \(\): Promise<void> => \{\n\}, 100\);/);

      const fakeNaNBlock = { getFieldValue: () => 'not-a-number' };
      const fakeGen = { statementToCode: () => '' };
      const nanCode = javascriptGenerator.forBlock.codock_interval(fakeNaNBlock, fakeGen);
      assert.match(nanCode, /, 1000\);/);

      const delayNaN = javascriptGenerator.forBlock.codock_delay({ getFieldValue: () => '' }, fakeGen);
      assert.equal(delayNaN, 'await codock.delay(1000);\n');
    } finally {
      ws.dispose();
    }
  });

  it('guards non-numeric OFFSET in codock_bodock_meal_offset to 0', () => {
    const [code] = javascriptGenerator.forBlock.codock_bodock_meal_offset({
      getFieldValue: () => 'invalid',
    });
    assert.ok(code.includes('codock.dual('), 'must wrap host API in codock.dual');
    assert.ok(code.includes('codock.neis.getMeal({ offsetDays: 0 })'), 'must normalize invalid OFFSET to 0');
  });

  it('ignores null or non-string compId entries in setCodockCompIdOptions without throwing', () => {
    assert.doesNotThrow(() => {
      setCodockCompIdOptions([
        { compId: null },
        { compId: undefined },
        { compId: 123 },
        { compId: '  btn_ok  ', label: '확인' },
      ]);
    });
  });
});
