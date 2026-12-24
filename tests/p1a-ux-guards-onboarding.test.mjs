import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as ts from 'typescript';
import * as Blockly from 'blockly';
import { javascriptGenerator, Order } from 'blockly/javascript';
import {
  inferPermissionsFromCode,
  isForbiddenPermission,
} from '../dist-electron/sdk/bdm-manifest.js';
import { exportFlutterBdm } from '../dist-electron/electron/exporters/flutterBdmExporter.js';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (spec) => {
      if (spec === 'blockly') return Blockly;
      if (spec === 'blockly/javascript') return { javascriptGenerator, Order };
      return require(spec);
    },
    mod,
    mod.exports
  );
  return mod.exports;
}

function collectToolboxBlockTypes(toolbox) {
  const types = [];
  for (const cat of toolbox.contents ?? []) {
    if (!Array.isArray(cat.contents)) continue;
    for (const item of cat.contents) {
      if (item && item.kind === 'block' && typeof item.type === 'string') {
        types.push(item.type);
      }
    }
  }
  return types;
}

describe('P1a Version Guard', () => {
  it('keeps package.json version at 0.9.7', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '0.9.7');
  });
});

describe('1) CDX-1 follow-up: Local draft resume card, overwrite confirmation & autosave indicator', () => {
  it('renders restorable local draft resume card ("이어서 작업하기 — <프로젝트명>" + "새로 시작") in HomeScreen', () => {
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');
    assert.match(homeSrc, /data-testid="codock-local-draft-card"/);
    assert.match(homeSrc, /data-testid="codock-resume-draft-btn"/);
    assert.match(homeSrc, /data-testid="codock-discard-draft-btn"/);
    assert.match(homeSrc, /이어서 작업하기 — \{localDraft\.name \|\| '새 프로젝트'\}/);
    assert.match(homeSrc, /새로 시작/);
    assert.match(homeSrc, /방금 자동 저장됨/);
  });

  it('wires handleResumeDraft -> setScreen("studio"), overwrite confirmation modal, and autosave status in App.tsx', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /const handleResumeDraft = useCallback\(\(\) => \{\s*setScreen\('studio'\);/);
    assert.match(appSrc, /data-testid="codock-draft-overwrite-modal"/);
    assert.match(appSrc, /data-testid="codock-draft-overwrite-confirm"/);
    assert.match(appSrc, /data-testid="codock-draft-overwrite-cancel"/);
    assert.match(appSrc, /기존 로컬 드래프트를 덮어쓸까요\?/);
    assert.match(appSrc, /if\s*\(!window\.codockElectron\?\.workspace\s*&&\s*hasLocalDraft\)/);
    assert.match(appSrc, /data-testid="codock-autosave-status"/);
    assert.match(appSrc, /방금 자동 저장됨/);
    assert.match(appSrc, /codock_draft_saved_at/);
  });
});

describe('2) CDX-5: Hide Store PR forbidden API blocks in Bo-dock projects & expose only in Electron', () => {
  const codockBlocks = loadTsModule('src/logic/codockBlocks.ts');

  it('hides all BODOCK_STORE_FORBIDDEN_BLOCK_TYPES in bodock-web and bodock-flutter toolboxes', () => {
    const forbidden = codockBlocks.BODOCK_STORE_FORBIDDEN_BLOCK_TYPES;
    assert.ok(Array.isArray(forbidden) && forbidden.length >= 10);
    for (const mustInclude of [
      'codock_net_fetch',
      'codock_net_json',
      'codock_node_read_file',
      'codock_node_write_file',
      'codock_node_exec',
      'codock_open_url',
    ]) {
      assert.ok(forbidden.includes(mustInclude), `Expected ${mustInclude} in forbidden block list`);
    }

    for (const kind of ['bodock-web', 'bodock-flutter']) {
      const tb = codockBlocks.getCodockToolbox(kind);
      const types = new Set(collectToolboxBlockTypes(tb));
      for (const blockType of forbidden) {
        assert.equal(
          types.has(blockType),
          false,
          `Forbidden block "${blockType}" must be hidden in ${kind} toolbox`
        );
      }
      const catNames = (tb.contents ?? []).map((c) => c.name);
      assert.equal(catNames.includes('네트워크 · JSON'), false, `Network category must be hidden in ${kind}`);
      assert.equal(catNames.includes('Node.js · NPM (Electron)'), false, `Node category must be hidden in ${kind}`);
    }
  });

  it('exposes forbidden API blocks in electron-app toolbox with "Bo-dock 스토어 제출 불가 API" tooltip', () => {
    codockBlocks.registerCodockBlocks();
    const electronTypes = new Set(collectToolboxBlockTypes(codockBlocks.getCodockToolbox('electron-app')));
    const ws = new Blockly.Workspace();
    try {
      for (const blockType of codockBlocks.BODOCK_STORE_FORBIDDEN_BLOCK_TYPES) {
        assert.equal(
          electronTypes.has(blockType),
          true,
          `Forbidden block "${blockType}" must be exposed in electron-app toolbox`
        );
        const blk = ws.newBlock(blockType);
        const tooltip = String(blk.getTooltip());
        assert.ok(
          tooltip.includes('Bo-dock 스토어 제출 불가 API'),
          `Block "${blockType}" tooltip must include "Bo-dock 스토어 제출 불가 API", got: "${tooltip}"`
        );
      }
    } finally {
      ws.dispose();
    }
  });

  it('ensures no block exposed in bodock-web or bodock-flutter toolbox triggers BODOCK_FORBIDDEN_PERMISSIONS', () => {
    codockBlocks.registerCodockBlocks();
    const ws = new Blockly.Workspace();
    try {
      for (const kind of ['bodock-web', 'bodock-flutter']) {
        const types = collectToolboxBlockTypes(codockBlocks.getCodockToolbox(kind));
        for (const blockType of types) {
          if (!blockType.startsWith('codock_')) continue;
          const gen = javascriptGenerator.forBlock[blockType];
          if (!gen) continue;
          const blk = ws.newBlock(blockType);
          const out = gen(blk, javascriptGenerator);
          const code = Array.isArray(out) ? String(out[0] ?? '') : String(out ?? '');
          const perms = inferPermissionsFromCode(code);
          const bad = perms.filter(isForbiddenPermission);
          assert.deepEqual(
            bad,
            [],
            `Block "${blockType}" exposed in ${kind} generated forbidden permissions: ${bad.join(', ')}`
          );
          blk.dispose();
        }
      }
    } finally {
      ws.dispose();
    }
  });
});

describe('3) CDX-6: .flutter.BDM compiler unconfigured guard & web mode guidance', () => {
  it('exposes export:getCapabilities in Electron main & preload for CODOCK_EVC_COMPILER detection', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron/preload.ts'), 'utf8');
    assert.match(mainSrc, /ipcMain\.handle\('export:getCapabilities'/);
    assert.match(mainSrc, /resolveEvcCompiler\(\)/);
    assert.match(mainSrc, /evcCompilerConfigured:\s*evcStatus\.configured/);
    assert.match(preloadSrc, /getCapabilities:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('export:getCapabilities'\)/);
  });

  it('disables .flutter.BDM in ExportModal with clear compiler/web notices while keeping desktop guidance', () => {
    const { FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON } = require('../dist-electron/sdk/conversion-rules.js');
    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(exportSrc, /FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON/);
    assert.match(FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON, /\.flutter\.BDM 내보내기 준비 중\(컴파일러 미설정\)/);
    assert.match(exportSrc, /\.web\.BDM만 생성 가능/);
    assert.match(exportSrc, /data-testid="codock-export-web-notice"/);
    assert.match(exportSrc, /data-testid="codock-export-flutter-bdm-btn"/);
    assert.match(exportSrc, /data-testid="codock-export-flutter-bdm-notice"/);
    assert.match(exportSrc, /disabled=\{flutterBdmDisabled\}/);
    assert.match(exportSrc, /Codock 데스크톱 앱/);
  });

  it('returns clear error from exportFlutterBdm when CODOCK_EVC_COMPILER is unset and no built-in Flutter SDK is present', async () => {
    const { resolveEvcCompiler } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
    const prev = process.env.CODOCK_EVC_COMPILER;
    delete process.env.CODOCK_EVC_COMPILER;
    try {
      const detected = resolveEvcCompiler({ envValue: undefined });
      if (detected.configured && detected.mode === 'builtin-flutter') {
        assert.equal(detected.status, 'ready');
        return;
      }
      const res = await exportFlutterBdm(
        {
          meta: {
            id: 'test-flutter-mod',
            name: '테스트 플러터',
            version: '1.0.0',
            author: 'tester',
            description: 'desc',
            category: 'tools',
            projectKind: 'bodock-flutter',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
          },
          uiJson: '{}',
          tsCode: '',
          dartCode: '',
        },
        path.join(ROOT, 'dist-electron')
      );
      assert.equal(res.ok, false);
      assert.match(res.message, /CODOCK_EVC_COMPILER/);
    } finally {
      if (prev !== undefined) process.env.CODOCK_EVC_COMPILER = prev;
    }
  });
});

describe('4) P1 Onboarding: 3-step interactive onboarding & starter block in empty workspace', () => {
  const codockBlocks = loadTsModule('src/logic/codockBlocks.ts');

  it('defines 3-step interactive onboarding with skip & localStorage persistence', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/OnboardingOverlay.tsx'), 'utf8');
    assert.match(src, /ONBOARDING_STORAGE_KEY\s*=\s*'codock_onboarding_completed'/);
    assert.match(src, /1\. 캔버스에서 화면 꾸미기/);
    assert.match(src, /2\. 블록으로 동작 붙이기/);
    assert.match(src, /3\. 실행\/내보내기/);
    assert.match(src, /data-testid="codock-onboarding-modal"/);
    assert.match(src, /data-testid="codock-onboarding-skip"/);
    assert.match(src, /건너뛰기/);
    assert.match(src, /localStorage/);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /hasCompletedOnboarding/);
    assert.match(appSrc, /<OnboardingOverlay/);
  });

  it('pre-places 1 starter block stack (앱 시작 -> 토스트 "안녕하세요") in empty block workspace', () => {
    codockBlocks.registerCodockBlocks();
    const resolvedEmpty = codockBlocks.resolveInitialBlocksXml('');
    assert.equal(resolvedEmpty, codockBlocks.STARTER_BLOCKS_XML);
    assert.match(resolvedEmpty, /codock_on_start/);
    assert.match(resolvedEmpty, /codock_toast/);
    assert.match(resolvedEmpty, /안녕하세요/);

    const customXml = '<xml xmlns="https://developers.google.com/blockly/xml"><block type="codock_on_click"></block></xml>';
    assert.equal(codockBlocks.resolveInitialBlocksXml(customXml), customXml);

    // Verify Blockly parses the starter XML cleanly and generates valid codock.toast code
    const ws = new Blockly.Workspace();
    try {
      const dom = Blockly.utils.xml.textToDom(resolvedEmpty);
      Blockly.Xml.domToWorkspace(dom, ws);
      const topBlocks = ws.getTopBlocks(false);
      assert.equal(topBlocks.length, 1);
      assert.equal(topBlocks[0].type, 'codock_on_start');
      const generated = javascriptGenerator.workspaceToCode(ws);
      assert.match(generated, /codock\.toast\(String\('안녕하세요'\)/);
    } finally {
      ws.dispose();
    }

    const wsSrc = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
    assert.match(wsSrc, /resolveInitialBlocksXml\(blocksXml\)/);
  });
});
