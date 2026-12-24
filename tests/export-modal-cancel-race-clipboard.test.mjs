import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');

test('ExportModal copyTextToClipboard catches document.execCommand throws cleanly', () => {
  assert.match(
    src,
    /try \{\s*return document\.execCommand\('copy'\);\s*\} catch \{\s*return false;\s*\} finally \{\s*document\.body\.removeChild\(ta\);\s*\}/
  );
});

test('ExportModal clears activeRequestIdRef and guards setBusy(false) across all 6 export handlers', () => {
  assert.match(src, /const finishExportRun = \(requestId: string \| null, signal: AbortSignal\) =>/);
  const finishCalls = src.match(/finishExportRun\(requestId, signal\);/g) || [];
  assert.equal(finishCalls.length, 6, 'all 6 export handlers must finalize via finishExportRun(requestId, signal)');
  assert.doesNotMatch(src, /clearActiveRequestId\(/, 'legacy clearActiveRequestId should be replaced by finishExportRun');
});

test('ExportModal guards aborted exports against duplicate cancel notifications and post-abort error overwrites', () => {
  assert.match(src, /await buildBrowserStorePrBundle\(project, \{ signal, enforceDualRuntime \}\);\s*if \(!isMountedRef\.current \|\| signal\.aborted\) return;/);
  assert.match(src, /await buildBrowserWebBdmPackage\(project, \{ signal, enforceDualRuntime \}\);\s*if \(!isMountedRef\.current \|\| signal\.aborted\) return;/);
  assert.match(src, /await buildWebDeployBundleFiles\(project, \{ enforceDualRuntime \}\);\s*if \(!isMountedRef\.current \|\| signal\.aborted\) return;/);
  const abortedCatchGuards = src.match(/catch \(e\) \{\s*if \(!isMountedRef\.current \|\| signal\.aborted\) return;/g) || [];
  assert.equal(abortedCatchGuards.length, 6, 'all 6 export catch blocks must ignore errors after abort');
});

test('ExportModal results mono-box prevents flex-shrink collapse inside modal-card', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/styles/studio.css'), 'utf8');
  assert.match(
    src,
    /className="mono-box export-results-box"[\s\S]*?flexShrink:\s*0,\s*minHeight:\s*84,\s*maxHeight:\s*220,\s*overflowY:\s*'auto'/
  );
  assert.match(css, /\.modal-card\s*>\s*\.mono-box,\s*\.export-results-box\s*\{\s*flex-shrink:\s*0;\s*\}/);
});
