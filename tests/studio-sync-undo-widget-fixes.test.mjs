import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { buildBrowserWebBdmPackage } from '../dist-electron/sdk/web-bdm-browser.js';

const ROOT = process.cwd();
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
const UI_TREE_SRC = fs.readFileSync(path.join(ROOT, 'src/utils/uiTreeUtils.ts'), 'utf8');

describe('BUG 1: lastBlockGeneratedTsRef divergence & overwrite guard', () => {
  it('initializes lastBlockGeneratedTsRef to empty string and drops !== null guard', () => {
    assert.ok(
      APP_SRC.includes("const lastBlockGeneratedTsRef = useRef<string>('');"),
      'lastBlockGeneratedTsRef must be initialized to empty string'
    );
    assert.equal(
      APP_SRC.includes('lastBlockGeneratedTsRef.current !== null'),
      false,
      'must not gate tsDivergedFromBlocks with !== null'
    );
    assert.ok(
      APP_SRC.includes('const tsDivergedFromBlocks = isTsCodeDiverged(') &&
        APP_SRC.includes('lastBlockGeneratedTsRef.current'),
      'tsDivergedFromBlocks must use isTsCodeDiverged(project.tsCode, lastBlockGeneratedTsRef.current)'
    );
  });

  it('resets lastBlockGeneratedTsRef to empty string on all project load paths (including folder open and tab conflict reload)', () => {
    assert.equal(
      APP_SRC.includes('lastBlockGeneratedTsRef.current = null'),
      false,
      'must not reset lastBlockGeneratedTsRef to null anywhere'
    );

    const resetCount = (APP_SRC.match(/lastBlockGeneratedTsRef\.current\s*=\s*'';/g) || []).length;
    assert.ok(
      resetCount >= 7,
      `expected at least 7 project-load resets of lastBlockGeneratedTsRef to '', found ${resetCount}`
    );

    const normalizedAppSrc = APP_SRC.replace(/\r\n/g, '\n');
    const openFolderIdx = normalizedAppSrc.indexOf('const handleOpenFolder = async () => {');
    assert.ok(openFolderIdx > -1, 'handleOpenFolder must exist');
    const nextHandlerIdx = normalizedAppSrc.indexOf('const handleSave =', openFolderIdx);
    const openFolderSlice = normalizedAppSrc.slice(
      openFolderIdx,
      nextHandlerIdx > openFolderIdx ? nextHandlerIdx : openFolderIdx + 900
    );
    assert.ok(
      openFolderSlice.includes("lastBlockGeneratedTsRef.current = '';"),
      'handleOpenFolder must reset lastBlockGeneratedTsRef to empty string'
    );
    assert.ok(
      openFolderSlice.includes('setProjectSessionId((n) => n + 1);'),
      'handleOpenFolder must bump projectSessionId'
    );

    const tabConflictIdx = APP_SRC.indexOf('다른 탭 최신 불러오기');
    assert.ok(tabConflictIdx > -1, 'tab conflict reload button must exist');
    const tabConflictSlice = APP_SRC.slice(Math.max(0, tabConflictIdx - 500), tabConflictIdx);
    assert.ok(
      tabConflictSlice.includes("lastBlockGeneratedTsRef.current = '';"),
      'load latest from another tab must reset lastBlockGeneratedTsRef to empty string'
    );
  });

  it('prompts window.confirm before overwriting diverged TS code and preserves TS code on cancel', () => {
    const syncIdx = APP_SRC.indexOf('const handleSyncFromBlocks = useCallback((blocksXml: string, tsCode: string) => {');
    assert.ok(syncIdx > -1, 'onSyncFromBlocks handler must exist');
    const syncSlice = APP_SRC.slice(syncIdx, syncIdx + 1100);

    assert.ok(
      syncSlice.includes('window.confirm('),
      'onSyncFromBlocks must confirm with user before overwriting diverged TS code'
    );
    assert.ok(
      syncSlice.includes('if (!confirmed)'),
      'onSyncFromBlocks must handle cancel branch'
    );
    assert.ok(
      syncSlice.includes('setProject((p) => ({ ...p, blocksXml }));'),
      'on cancel, onSyncFromBlocks must update only blocksXml and preserve existing tsCode'
    );
    assert.ok(
      syncSlice.includes('lastBlockGeneratedTsRef.current = tsCode;') &&
        syncSlice.includes('setProject((p) => ({ ...p, blocksXml, tsCode }));'),
      'on confirm, onSyncFromBlocks must update lastBlockGeneratedTsRef and regenerate tsCode'
    );
  });
});

describe('BUG 2: Blockly undo/redo preserved across tab switches', () => {
  it('keeps BlocklyWorkspace mounted with key={projectSessionId} and hides via CSS display toggle', () => {
    assert.equal(
      /\{mode === 'blocks' && \(\s*<BlocklyWorkspace/.test(APP_SRC),
      false,
      'BlocklyWorkspace must NOT be conditionally unmounted on mode !== "blocks"'
    );
    assert.ok(
      APP_SRC.includes("display: mode === 'blocks' ? 'flex' : 'none'"),
      'BlocklyWorkspace wrapper must toggle CSS display between flex and none'
    );
    assert.ok(
      /<BlocklyWorkspace\s+key=\{projectSessionId\}/.test(APP_SRC),
      'BlocklyWorkspace must keep key={projectSessionId}'
    );
  });

  it('does not hijack global Ctrl+Z or Ctrl+Y shortcuts in App.tsx', () => {
    const keydownIdx = APP_SRC.indexOf('// Global IDE keyboard shortcuts');
    assert.ok(keydownIdx > -1);
    const keydownSlice = APP_SRC.slice(keydownIdx, keydownIdx + 2200);
    assert.equal(
      /e\.key\.toLowerCase\(\)\s*===\s*['"]z['"]|e\.key\s*===\s*['"]z['"]|e\.key\s*===\s*['"]y['"]/i.test(
        keydownSlice
      ),
      false,
      'App.tsx must not add global Ctrl+Z / Ctrl+Y handlers so Monaco retains its own undo/redo'
    );
  });
});

describe('BUG 3: Exported widget.html is live and wires widget_status & widget_open_btn', () => {
  const STARTER_WIDGET_JSON = JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { title: '홈 위젯', padding: 12, gap: 8, background: '#0F172A' },
      displayName: 'PageContainer',
      custom: {},
      hidden: false,
      nodes: ['w_card_1'],
      linkedNodes: {},
    },
    w_card_1: {
      type: { resolvedName: 'CardBox' },
      isCanvas: true,
      props: { compId: 'widget_card', title: '오늘의 요약 위젯', padding: 12, radius: 14 },
      displayName: 'CardBox',
      custom: {},
      parent: 'ROOT',
      hidden: false,
      nodes: ['w_txt_1', 'w_btn_1'],
      linkedNodes: {},
    },
    w_txt_1: {
      type: { resolvedName: 'CodockText' },
      isCanvas: false,
      props: {
        compId: 'widget_status',
        text: '위젯 데이터를 불러오는 중...',
        fontSize: 13,
        bold: false,
        color: '#E2E8F0',
      },
      displayName: 'CodockText',
      custom: {},
      parent: 'w_card_1',
      hidden: false,
      nodes: [],
      linkedNodes: {},
    },
    w_btn_1: {
      type: { resolvedName: 'CodockButton' },
      isCanvas: false,
      props: { compId: 'widget_open_btn', label: '앱 열기', variant: 'primary', fullWidth: true },
      displayName: 'CodockButton',
      custom: {},
      parent: 'w_card_1',
      hidden: false,
      nodes: [],
      linkedNodes: {},
    },
  });

  function extractWidgetBridgeScript(widgetHtml) {
    const match = widgetHtml.match(
      /<script data-codock-widget-bridge="1">([\s\S]*?)<\/script>/
    );
    assert.ok(match, 'widget.html must include data-codock-widget-bridge script');
    return match[1];
  }

  function runWidgetBridgeInSandbox(bridgeScript, opts = {}) {
    const store = new Map(Object.entries(opts.initialStorage || {}));
    const windowListeners = new Map();
    const docListeners = new Map();
    const btnListeners = new Map();
    const postedMessages = [];
    const bodockOpenCalls = [];
    const timers = [];

    const statusEl = {
      id: 'widget_status',
      textContent: opts.initialStatusText ?? '위젯 데이터를 불러오는 중...',
    };
    const openBtn = {
      id: 'widget_open_btn',
      dataset: {},
      addEventListener(type, fn) {
        if (!btnListeners.has(type)) btnListeners.set(type, []);
        btnListeners.get(type).push(fn);
      },
    };

    const localStorageMock = {
      get length() {
        return store.size;
      },
      key(i) {
        return Array.from(store.keys())[i] ?? null;
      },
      getItem(k) {
        return store.has(k) ? store.get(k) : null;
      },
      setItem(k, v) {
        store.set(k, String(v));
      },
      removeItem(k) {
        store.delete(k);
      },
    };

    const parentMock = opts.standalone
      ? null
      : {
          postMessage(msg, target) {
            postedMessages.push({ msg, target });
          },
        };

    const windowObj = {
      __BODOCK_WIDGET_MODE__: true,
      __BODOCK_MODULE_ID__: opts.moduleId || 'class-notice',
      localStorage: localStorageMock,
      BodockSDK: opts.withBodockSdk
        ? {
            widget: {
              openApp(params) {
                bodockOpenCalls.push(params);
              },
            },
          }
        : undefined,
      location: { assign() {} },
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
      setTimeout(fn) {
        fn();
        return 1;
      },
      setInterval(fn, ms) {
        timers.push({ fn, ms });
        return timers.length;
      },
      clearInterval() {},
    };
    windowObj.parent = opts.standalone ? windowObj : parentMock;

    const documentObj = {
      readyState: 'complete',
      getElementById(id) {
        if (id === 'widget_status') return statusEl;
        if (id === 'widget_open_btn') return openBtn;
        return null;
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    };

    const sandbox = {
      window: windowObj,
      document: documentObj,
      console,
    };
    vm.runInNewContext(bridgeScript, sandbox);

    return {
      statusEl,
      openBtn,
      store,
      postedMessages,
      bodockOpenCalls,
      timers,
      triggerStorageEvent(key) {
        for (const fn of windowListeners.get('storage') || []) {
          fn({ key });
        }
      },
      clickOpenButton() {
        for (const fn of btnListeners.get('click') || []) {
          fn();
        }
      },
    };
  }

  it('replaces endless loading text in STARTER_WIDGET_UI_JSON with a sensible default', () => {
    assert.equal(
      UI_TREE_SRC.includes('위젯 데이터를 불러오는 중...'),
      false,
      'STARTER_WIDGET_UI_JSON must not contain endless loading placeholder text'
    );
    assert.ok(UI_TREE_SRC.includes("compId: 'widget_status'"));
    assert.ok(UI_TREE_SRC.includes("compId: 'widget_open_btn'"));
  });

  it('generates live widget.html that updates widget_status from localStorage, refreshes on storage events, handles empty state, and wires widget_open_btn', async () => {
    const pkg = await buildBrowserWebBdmPackage({
      meta: {
        id: 'class-notice',
        name: '학급 알림장',
        version: '0.3.0.0',
        author: 'hiJiwho',
        description: '테스트 프로젝트',
        category: 'classroom',
        projectKind: 'bodock-web',
        widgetEnabled: true,
      },
      uiJson: JSON.stringify({
        ROOT: {
          type: { resolvedName: 'PageContainer' },
          isCanvas: true,
          props: { title: '학급 알림장' },
          nodes: [],
          linkedNodes: {},
        },
      }),
      widgetUiJson: STARTER_WIDGET_JSON,
      tsCode: "await codock.storage.set('latest_notice', '내일 체육복 지참');",
    });

    assert.equal(pkg.ok, true, pkg.message);
    const widgetHtml = await pkg.zip.file('widget.html').async('string');
    assert.ok(widgetHtml.includes('id="widget_status"'));
    assert.ok(widgetHtml.includes('id="widget_open_btn"'));

    const bridgeScript = extractWidgetBridgeScript(widgetHtml);

    // 1) Empty state replaces legacy loading text with a sensible fallback
    const emptyRun = runWidgetBridgeInSandbox(bridgeScript, {
      moduleId: 'class-notice',
      initialStorage: {},
      initialStatusText: '위젯 데이터를 불러오는 중...',
    });
    await new Promise((r) => setImmediate(r));
    assert.notEqual(emptyRun.statusEl.textContent, '위젯 데이터를 불러오는 중...');
    assert.ok(emptyRun.statusEl.textContent.includes('저장된 상태가 없습니다'));
    assert.ok(emptyRun.timers.length > 0, 'widget bridge must schedule periodic refresh');

    // 2) Live stored state renders into widget_status and updates on storage event
    const liveRun = runWidgetBridgeInSandbox(bridgeScript, {
      moduleId: 'class-notice',
      initialStorage: {
        'codock_storage_class-notice_latest_notice': JSON.stringify('수학 수행평가 금요일'),
      },
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(
      liveRun.statusEl.textContent.includes('수학 수행평가 금요일'),
      `expected live stored state in widget_status, got: ${liveRun.statusEl.textContent}`
    );

    liveRun.store.set(
      'codock_storage_class-notice_latest_notice',
      JSON.stringify('과학 실험 준비물 챙기기')
    );
    liveRun.triggerStorageEvent('codock_storage_class-notice_latest_notice');
    await new Promise((r) => setImmediate(r));
    assert.ok(
      liveRun.statusEl.textContent.includes('과학 실험 준비물 챙기기'),
      `expected storage event refresh in widget_status, got: ${liveRun.statusEl.textContent}`
    );

    // 3) Clicking widget_open_btn posts open-app message to Bo-dock host iframe parent
    liveRun.clickOpenButton();
    assert.equal(liveRun.postedMessages.length, 1);
    assert.equal(liveRun.postedMessages[0].msg.type, 'bodock:widget:open-app');
    assert.equal(liveRun.postedMessages[0].msg.moduleId, 'class-notice');

    // 4) Clicking widget_open_btn calls BodockSDK.widget.openApp when available
    const sdkRun = runWidgetBridgeInSandbox(bridgeScript, {
      moduleId: 'class-notice',
      withBodockSdk: true,
    });
    sdkRun.clickOpenButton();
    assert.equal(sdkRun.bodockOpenCalls.length, 1);
    assert.equal(sdkRun.bodockOpenCalls[0].moduleId, 'class-notice');
  });
});
