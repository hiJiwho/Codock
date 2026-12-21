import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { assembleWebBundleFiles } from '../dist-electron/sdk/ir-core.js';
import { buildWebTitlebarScript } from '../dist-electron/sdk/titlebar-spec.js';
import {
  buildBdmManifest,
  inferPermissionsFromCode,
  validateForStorePr,
} from '../dist-electron/sdk/bdm-manifest.js';

const ROOT = process.cwd();

/**
 * Live BodockSDK v2.0.0 surface (canonical mirror of Bodock/sdk/bodock-sdk/bodock-sdk.d.ts).
 */
const LIVE_BODOCK_SDK_V2 = {
  version: null,
  isNative: null,
  school: new Set(['getProfile']),
  neis: new Set(['getMeal', 'getMonthMeals', 'getSchedule']),
  timetable: new Set(['getToday', 'getWeek']),
  kv: new Set(['get', 'set', 'remove']),
  toast: new Set(['show']),
  theme: new Set(['get']),
  storage: new Set(['get', 'set', 'remove', 'clear']),
  widget: new Set(['id', 'isWidgetMode', 'getSize', 'onResize', 'openApp', 'requestRefresh']),
  ui: new Set(['toast', 'close']),
};

function collectFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('dist')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function findInvalidBodockSdkCalls(sourceText, label) {
  const violations = [];
  // Strip single-line and multi-line comments to avoid false positives in doc comments
  const cleaned = sourceText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  const re = /\bBodockSDK\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)(?:\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*))?/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const ns = m[1];
    const member = m[2];
    if (!(ns in LIVE_BODOCK_SDK_V2)) {
      violations.push(`${label}: BodockSDK.${ns}${member ? '.' + member : ''}`);
      continue;
    }
    const allowedMembers = LIVE_BODOCK_SDK_V2[ns];
    if (member && allowedMembers && !allowedMembers.has(member)) {
      violations.push(`${label}: BodockSDK.${ns}.${member}`);
    }
  }
  return violations;
}

describe('CDX-1: Web login gate relaxation & local browser guest editing', () => {
  it('relaxes web login gate with storageMode !== local and provides guest start button', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /if\s*\(\s*!isElectron\s*&&\s*!googleAuth\s*&&\s*storageMode\s*!==\s*'local'\s*\)/);
    assert.match(appSrc, /data-testid="codock-web-guest-button"/);
    assert.match(appSrc, /로그인 없이 시작 \(이 브라우저에 자동 저장\)/);
    assert.match(appSrc, /handleSelectStorageMode\('local'\)/);
  });

  it('reuses storage status badge (로컬(브라우저) / Drive 연결됨 / 동기화 오류) and prompts draft migration on first login', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /로컬\(브라우저\)/);
    assert.match(appSrc, /Drive 연결됨/);
    assert.match(appSrc, /동기화 오류/);
    assert.match(appSrc, /data-testid="codock-draft-migration-prompt"/);
    assert.match(appSrc, /로컬 드래프트를 Drive로 옮기시겠어요\?/);
    assert.match(appSrc, /localStorage\.setItem\('codock_draft_project'|safeWriteLocalDraft\(/);
  });

  it('prompts login when submitting Store PR in unauthenticated mode', () => {
    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(exportSrc, /isSignedIn\?:/);
    assert.match(exportSrc, /onRequireLogin\?:/);
    assert.match(exportSrc, /Bo-dock Store PR 제출은 Google 로그인 후 이용할 수 있습니다\./);
  });
});

describe('CDX-2: Remove hardcoded role=teacher from Codock OAuth URL', () => {
  it('omits role=teacher and keeps app=codock, target=web, scope=drive.appdata', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    assert.doesNotMatch(src, /role:\s*'teacher'/);
    assert.doesNotMatch(src, /role=teacher/);
    assert.match(src, /app:\s*'codock'/);
    assert.match(src, /target:\s*'web'/);
    assert.match(src, /scope:\s*'drive\.appdata'/);
  });
});

describe('CDX-3: Generated shim alignment with live BodockSDK v2.0.0', () => {
  it('CI static guard: forbids calling any BodockSDK API outside live BodockSDK v2.0.0', () => {
    const sourceFiles = [
      ...collectFiles(path.join(ROOT, 'sdk'), ['.ts', '.mjs']),
      ...collectFiles(path.join(ROOT, 'src'), ['.ts', '.tsx']),
      ...collectFiles(path.join(ROOT, 'electron'), ['.ts']),
    ];

    const violations = [];
    for (const file of sourceFiles) {
      const rel = path.relative(ROOT, file);
      // bdm-manifest.ts contains permission regexes, not runtime calls
      if (rel === path.join('sdk', 'bdm-manifest.ts')) continue;
      const content = fs.readFileSync(file, 'utf8');
      violations.push(...findInvalidBodockSdkCalls(content, rel));
    }

    const { js: generatedShim } = assembleWebBundleFiles(
      { id: 'ci-check', name: 'CI Check', uiJson: '{}', projectKind: 'bodock-web' },
      ''
    );
    violations.push(...findInvalidBodockSdkCalls(generatedShim, 'generated:assembleWebBundleFiles'));

    const generatedTitlebar = buildWebTitlebarScript({ isPreview: false });
    violations.push(...findInvalidBodockSdkCalls(generatedTitlebar, 'generated:buildWebTitlebarScript'));

    assert.deepEqual(
      violations,
      [],
      `Found calls to BodockSDK APIs missing in live BodockSDK v2.0.0:\n${violations.join('\n')}`
    );
  });

  it('maps getTodayMeals & getTimetable to live BodockSDK v2.0.0 and warns on unsupported APIs', async () => {
    const { js: shimJs } = assembleWebBundleFiles(
      { id: 'shim-test', name: 'Shim Test', uiJson: '{}', projectKind: 'bodock-web' },
      'window.__testCodock = codock;'
    );

    const calls = {
      getMealArgs: [],
      getTodayCalls: 0,
      toastMessages: [],
      warnMessages: [],
    };

    let domContentLoadedHandler = null;
    const mockWindow = {
      BodockSDK: {
        version: '2.0.0',
        isNative: true,
        neis: {
          async getMeal(opts) {
            calls.getMealArgs.push(opts);
            return { dishes: ['현미밥', '된장찌개', '불고기'] };
          },
        },
        timetable: {
          async getToday() {
            calls.getTodayCalls += 1;
            return {
              periods: [
                { period: 1, subject: '수학' },
                { period: 2, subject: '과학' },
              ],
            };
          },
        },
        toast: {
          async show(msg) {
            calls.toastMessages.push(String(msg));
          },
        },
      },
      addEventListener(evt, fn) {
        if (evt === 'DOMContentLoaded') domContentLoadedHandler = fn;
      },
    };

    const sandbox = {
      window: mockWindow,
      document: {
        getElementById: () => null,
        createElement: () => ({ style: {} }),
        body: { appendChild: () => {} },
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: {},
      console: {
        log: () => {},
        error: () => {},
        warn: (...args) => calls.warnMessages.push(args.join(' ')),
      },
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(shimJs, sandbox);
    assert.equal(typeof domContentLoadedHandler, 'function');
    await domContentLoadedHandler();

    const codock = mockWindow.__testCodock;
    assert.ok(codock, 'codock runtime should be exposed');

    const meals = await codock.neis.getTodayMeals();
    assert.deepEqual(Array.from(meals), ['현미밥', '된장찌개', '불고기']);
    assert.equal(calls.getMealArgs.length, 1);
    assert.equal(calls.getMealArgs[0].offsetDays, 0);

    const timetable = await codock.neis.getTimetable();
    assert.deepEqual(Array.from(timetable), ['수학', '과학']);
    assert.equal(calls.getTodayCalls, 1);

    // Unsupported APIs in Bo-dock container must warn via console.warn + toast
    await codock.os.clipboardSet('hello');
    const clip = await codock.os.clipboardGet();
    assert.equal(clip, '');
    codock.os.openUrl('https://example.com');
    codock.module.open('meals');
    codock.event.emit('notice.updated', 'hi');

    assert.equal(calls.warnMessages.length, 5);
    assert.equal(calls.toastMessages.length, 5);
    for (const msg of [...calls.warnMessages, ...calls.toastMessages]) {
      assert.match(msg, /보독 컨테이너에서 지원되지 않음/);
    }
  });

  it('uses live { offsetDays, ymd } signature for codock.neis.getMeal in starter templates', () => {
    const starterSrc = fs.readFileSync(path.join(ROOT, 'sdk/starter-templates.ts'), 'utf8');
    assert.doesNotMatch(starterSrc, /getMeal\(\{\s*schoolName/);
    assert.match(starterSrc, /codock\.neis\.getMeal\(\{\s*offsetDays:\s*0\s*\}\)/);

    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');
    assert.doesNotMatch(homeSrc, /codock\.neis\.getMeal\(formatYmd\(0\)\)/);
    assert.match(homeSrc, /codock\.neis\.getMeal\(\{\s*offsetDays:\s*0,\s*ymd:\s*formatYmd\(0\)\s*\}\)/);
  });
});

describe('CDX-4: Blockly storage blocks use safe codock.storage permission', () => {
  it('generates codock.storage.* with 기기 저장(저장소) label and keeps separate 보독 KV blocks', () => {
    const blocksSrc = fs.readFileSync(path.join(ROOT, 'src/logic/codockBlocks.ts'), 'utf8');
    assert.match(blocksSrc, /type:\s*'codock_kv_set'[\s\S]*?message0:\s*'기기 저장\(저장소\)/);
    assert.match(blocksSrc, /type:\s*'codock_kv_get'[\s\S]*?message0:\s*'기기 저장\(저장소\)/);
    assert.match(blocksSrc, /type:\s*'codock_kv_remove'[\s\S]*?message0:\s*'기기 저장\(저장소\)/);
    assert.match(blocksSrc, /forBlock\['codock_kv_set'\][\s\S]*?codock\.storage\.set/);
    assert.match(blocksSrc, /forBlock\['codock_kv_get'\][\s\S]*?codock\.storage\.get/);
    assert.match(blocksSrc, /forBlock\['codock_kv_remove'\][\s\S]*?codock\.storage\.remove/);
    assert.match(blocksSrc, /type:\s*'codock_bodock_kv_set'[\s\S]*?\[보독 KV\]/);
  });

  it('infers safe storage permission (auto-merge) for codock.storage.* without triggering kv permission', () => {
    const generatedCode = `
      await codock.storage.set('latest_notice', 'hello');
      const v = (await codock.storage.get('latest_notice')) ?? '';
      await codock.storage.remove('latest_notice');
    `;
    const perms = inferPermissionsFromCode(generatedCode);
    assert.deepEqual(perms, ['storage']);

    const manifest = buildBdmManifest(
      {
        meta: {
          id: 'safe-storage-mod',
          name: '안전 저장소 모듈',
          version: '1.0.0',
          author: 'tester',
          description: 'storage 안전 권한 테스트',
          category: 'tools',
        },
        tsCode: generatedCode,
      },
      { kind: 'web' }
    );
    assert.deepEqual(manifest.permissions, ['storage']);
    const storeCheck = validateForStorePr(manifest);
    assert.equal(storeCheck.valid, true);
    assert.equal(storeCheck.reviewPolicy, 'auto-merge');
  });
});
