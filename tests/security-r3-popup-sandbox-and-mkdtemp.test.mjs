import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const helperSrc = fs.readFileSync(path.join(ROOT, 'src/utils/sandboxedPopupPreview.ts'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8').replace(/\r\n/g, '\n');

function loadPopupHelper() {
  const transpiled = ts.transpileModule(helperSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => { throw new Error('unexpected require'); }, mod);
  return mod.exports;
}

describe('CDK-R3-01 (P1): Sandboxed web popup preview isolation', () => {
  it('enforces sandbox flags without allow-same-origin and renders untrusted HTML only into iframe.srcdoc', () => {
    const {
      POPUP_PREVIEW_SANDBOX_FLAGS,
      buildSandboxedPopupWrapperHtml,
      renderSandboxedPopupPreview,
    } = loadPopupHelper();

    assert.equal(
      POPUP_PREVIEW_SANDBOX_FLAGS,
      'allow-scripts allow-forms allow-modals allow-popups allow-downloads'
    );
    assert.ok(
      !POPUP_PREVIEW_SANDBOX_FLAGS.includes('allow-same-origin'),
      'sandbox flags must NEVER include allow-same-origin'
    );

    const wrapper = buildSandboxedPopupWrapperHtml('Demo <script>alert(1)</script>');
    assert.match(wrapper, /sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"/);
    assert.match(wrapper, /http-equiv="Content-Security-Policy"/);
    assert.match(wrapper, /default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none';/);
    assert.ok(!wrapper.includes('allow-same-origin'));
    assert.ok(!wrapper.includes('<script>alert(1)</script>'), 'title must be HTML-escaped');

    let writtenHtml = '';
    let focused = false;
    const attrs = new Map();
    const fakeIframe = {
      srcdoc: '',
      setAttribute(k, v) {
        attrs.set(k, v);
      },
    };
    const fakePopup = {
      closed: false,
      focus() {
        focused = true;
      },
      document: {
        open() {},
        write(content) {
          writtenHtml += content;
        },
        close() {},
        getElementById(id) {
          return id === 'codock-preview-frame' ? fakeIframe : null;
        },
      },
    };

    const payload = '<script>localStorage.getItem("codock_google_access_token")</script>';
    const ok = renderSandboxedPopupPreview(fakePopup, 'My App', payload);
    assert.equal(ok, true);
    assert.equal(focused, true);
    assert.equal(fakeIframe.srcdoc, payload);
    assert.equal(attrs.get('sandbox'), POPUP_PREVIEW_SANDBOX_FLAGS);
    assert.ok(
      !writtenHtml.includes('codock_google_access_token'),
      'untrusted preview HTML must NEVER be passed into popup.document.write'
    );
  });

  it('handles null/blocked and closed popups gracefully without throwing', () => {
    const { renderSandboxedPopupPreview } = loadPopupHelper();
    assert.equal(renderSandboxedPopupPreview(null, 'App', '<p>hi</p>'), false);
    assert.equal(
      renderSandboxedPopupPreview({ closed: true, document: { open() { throw new Error('must not call'); } } }, 'App', '<p>hi</p>'),
      false
    );
  });

  it('wires renderSandboxedPopupPreview in App.tsx handleRunPopup and forbids direct popup.document.write(html)', () => {
    const start = appSrc.indexOf('const handleRunPopup = async () => {');
    const end = appSrc.indexOf('const handleJumpToCode = useCallback(', start);
    assert.ok(start >= 0 && end > start, 'handleRunPopup block not found');
    const block = appSrc.slice(start, end);

    assert.match(appSrc, /import \{ renderSandboxedPopupPreview \} from '\.\/utils\/sandboxedPopupPreview';/);
    assert.match(block, /renderSandboxedPopupPreview\(popup,\s*project\.meta\.name,\s*html\)/);
    assert.ok(
      !/popup\.document\.write\s*\(/.test(block),
      'handleRunPopup must NOT call popup.document.write directly'
    );
  });
});

describe('CDK-R3-02 (P3): Unpredictable mkdtemp preview directory & cleanup in electron/main.ts', () => {
  it('uses fs.mkdtempSync instead of predictable codock-live-preview path and cleans up on close/quit', () => {
    const previewStart = mainSrc.indexOf('function openPreviewPopup(');
    const previewEnd = mainSrc.indexOf('function registerIpcHandlers(');
    assert.ok(previewStart >= 0 && previewEnd > previewStart);
    const previewBlock = mainSrc.slice(previewStart, previewEnd);

    assert.ok(
      !previewBlock.includes("'codock-live-preview'"),
      'openPreviewPopup must NOT use predictable codock-live-preview tmpdir path'
    );
    assert.match(previewBlock, /fs\.mkdtempSync\(\s*path\.join\(os\.tmpdir\(\),\s*`codock-preview-/);
    assert.match(previewBlock, /isFileUrlWithinDir\(targetUrl,\s*activePreviewDir\)/);
    assert.match(previewBlock, /cleanupPreviewDir\(prevPreviewDir\)/);
    assert.match(previewBlock, /previewWindow\.on\('closed'[\s\S]*?cleanupPreviewDir\(activePreviewDir\)/);
    assert.match(mainSrc, /app\.on\('before-quit'[\s\S]*?cleanupPreviewDir\(activePreviewDir\)/);
  });
});
