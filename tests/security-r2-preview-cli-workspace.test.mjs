import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const {
  WINDOWS_SHELL_META_RE,
  validateCliArgs,
  quoteWindowsCmdArg,
  buildWindowsCmdCommandLine,
  isPathWithinAllowedRoots,
  isFileUrlWithinDir,
} = require('../dist-electron/electron/securityGuards.js');

const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8').replace(/\r\n/g, '\n');
const previewPreloadSrc = fs
  .readFileSync(path.join(ROOT, 'electron/preload-preview.ts'), 'utf8')
  .replace(/\r\n/g, '\n');
const bridgeSrc = fs
  .readFileSync(path.join(ROOT, 'electron/cli/antigravityBridge.ts'), 'utf8')
  .replace(/\r\n/g, '\n');

describe('CDK-R2-01: Preview popup isolation, IPC sender guard & prod dist URL containment', () => {
  it('exposes only minimal windowControls in preload-preview.ts with zero privileged APIs', () => {
    assert.match(previewPreloadSrc, /contextBridge\.exposeInMainWorld\('codockElectron'/);
    assert.match(previewPreloadSrc, /windowControls:/);
    assert.match(previewPreloadSrc, /ipcRenderer\.invoke\('window-controls'/);
    for (const forbidden of ['cli:', 'mcp:', 'workspace:', 'export:', 'shell:', 'preview:']) {
      assert.ok(
        !previewPreloadSrc.includes(forbidden),
        `preload-preview.ts must NOT expose privileged IPC prefix: ${forbidden}`
      );
    }
  });

  it('wires preload-preview.js, sandbox: true, and previewDir navigation containment in openPreviewPopup', () => {
    const previewStart = mainSrc.indexOf('function openPreviewPopup(');
    const previewEnd = mainSrc.indexOf('function registerIpcHandlers(');
    assert.ok(previewStart >= 0 && previewEnd > previewStart);
    const previewBlock = mainSrc.slice(previewStart, previewEnd);

    assert.match(previewBlock, /preload:\s*path\.join\(__dirname,\s*'preload-preview\.js'\)/);
    assert.match(previewBlock, /contextIsolation:\s*true/);
    assert.match(previewBlock, /nodeIntegration:\s*false/);
    assert.match(previewBlock, /sandbox:\s*true/);
    assert.match(previewBlock, /isFileUrlWithinDir\(targetUrl,\s*(?:activePreviewDir|previewDir)\)/);
  });

  it('verifies event.sender === mainWindow.webContents on every privileged ipcMain.handle', () => {
    assert.match(
      mainSrc,
      /function requireMainSender\(event:\s*Electron\.IpcMainInvokeEvent,\s*channel:\s*string\):\s*void[\s\S]*?event\.sender !== mainWindow\.webContents/
    );

    const privilegedChannels = [
      'preview:open',
      'workspace:getDefaultDir',
      'workspace:pickFolder',
      'workspace:loadProject',
      'workspace:saveProject',
      'workspace:saveRecoverySnapshot',
      'workspace:loadRecoverySnapshot',
      'workspace:clearRecoverySnapshot',
      'shell:openPath',
      'export:getCapabilities',
      'export:webBdm',
      'export:flutterBdm',
      'export:electronApp',
      'export:cancel',
      'mcp:start',
      'mcp:stop',
      'mcp:status',
      'cli:start',
      'cli:sendInput',
      'cli:kill',
      'cli:detectTools',
    ];

    for (const ch of privilegedChannels) {
      const guardCall = `requireMainSender(event, '${ch}')`;
      assert.ok(mainSrc.includes(guardCall), `Missing requireMainSender guard for ${ch}`);
    }

    // window-controls must explicitly restrict to mainWindow or previewWindow
    assert.match(
      mainSrc,
      /'window-controls'[\s\S]*?event\.sender === mainWindow\.webContents[\s\S]*?event\.sender === previewWindow\.webContents/
    );
  });

  it('restricts isAppUrl in production to PROD_DIST_DIR via isFileUrlWithinDir', () => {
    assert.match(mainSrc, /const PROD_DIST_DIR = path\.resolve\(__dirname,\s*'\.\.',\s*'\.\.',\s*'dist'\)/);
    assert.match(mainSrc, /function isAppUrl\(url:\s*string\):\s*boolean[\s\S]*?isFileUrlWithinDir\(url,\s*PROD_DIST_DIR\)/);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-dist-guard-'));
    try {
      const distDir = path.join(tmpDir, 'dist');
      const outsideDir = path.join(tmpDir, 'dist-evil');
      fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
      fs.mkdirSync(outsideDir, { recursive: true });
      const indexHtml = path.join(distDir, 'index.html');
      const assetJs = path.join(distDir, 'assets', 'app.js');
      const outsideHtml = path.join(outsideDir, 'evil.html');
      fs.writeFileSync(indexHtml, '<html></html>');
      fs.writeFileSync(assetJs, '');
      fs.writeFileSync(outsideHtml, '<html></html>');

      assert.equal(isFileUrlWithinDir(pathToFileURL(indexHtml).href, distDir), true);
      assert.equal(isFileUrlWithinDir(pathToFileURL(assetJs).href, distDir), true);
      assert.equal(isFileUrlWithinDir(pathToFileURL(outsideHtml).href, distDir), false);
      assert.equal(isFileUrlWithinDir('https://example.com/index.html', distDir), false);
      assert.equal(isFileUrlWithinDir('file://not-valid%ZZ', distDir), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('CDK-R2-02: Windows CLI command injection guard & safe argument quoting', () => {
  it('accepts safe CLI args and rejects all Windows shell metacharacters', () => {
    assert.deepEqual(validateCliArgs(undefined), []);
    assert.deepEqual(validateCliArgs(['--port', '47821', 'hello-world', '한글 인자']), [
      '--port',
      '47821',
      'hello-world',
      '한글 인자',
    ]);

    const badPayloads = [
      'ok & calc.exe',
      'ok | whoami',
      'a < b',
      'a > out.txt',
      'a^b',
      '%COMSPEC%',
      '(echo hi)',
      'echo !PATH!',
      'line1\rline2',
      'line1\nline2',
      'quote"break',
      'nul\0byte',
    ];
    for (const payload of badPayloads) {
      assert.ok(WINDOWS_SHELL_META_RE.test(payload), `regex should match ${JSON.stringify(payload)}`);
      assert.throws(
        () => validateCliArgs([payload]),
        /셸 메타문자/,
        `validateCliArgs must reject ${JSON.stringify(payload)}`
      );
    }

    assert.throws(() => validateCliArgs('not-an-array'), /문자열 배열/);
    assert.throws(() => validateCliArgs([123]), /모두 문자열/);
  });

  it('quotes Windows paths with spaces safely and forbids shell: true in antigravityBridge.ts', () => {
    const cmdLine = buildWindowsCmdCommandLine('C:\\Program Files\\Antigravity\\antigravity.cmd', [
      '--workspace',
      'C:\\Users\\My User\\Project',
    ]);
    assert.equal(
      cmdLine,
      '""C:\\Program Files\\Antigravity\\antigravity.cmd" "--workspace" "C:\\Users\\My User\\Project""'
    );
    assert.throws(() => quoteWindowsCmdArg('bad\narg'), /제어 문자/);

    assert.match(bridgeSrc, /validateCliArgs\((?:args|rawArgsList|safeRawArgs)\)/);
    assert.match(bridgeSrc, /shell:\s*false/);
    assert.doesNotMatch(bridgeSrc, /shell:\s*useShell/);
    assert.doesNotMatch(bridgeSrc, /shell:\s*true/);
    assert.match(bridgeSrc, /windowsVerbatimArguments:\s*true/);
    assert.match(mainSrc, /'cli:start'[\s\S]*?validateCliArgs\(args\)/);
  });
});

describe('CDK-R2-03: Workspace directory containment & cli:start cwd guard', () => {
  it('enforces allowedWorkspaceRoots containment and prevents prefix/traversal escapes', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-ws-guard-'));
    try {
      const allowedRoot = path.join(tmpBase, 'user-home');
      const siblingRoot = path.join(tmpBase, 'user-home-evil');
      const nestedDir = path.join(allowedRoot, 'CodockProjects', 'my-app');
      fs.mkdirSync(nestedDir, { recursive: true });
      fs.mkdirSync(siblingRoot, { recursive: true });

      assert.equal(isPathWithinAllowedRoots(allowedRoot, [allowedRoot]), true);
      assert.equal(isPathWithinAllowedRoots(nestedDir, [allowedRoot]), true);
      assert.equal(
        isPathWithinAllowedRoots(path.join(allowedRoot, 'new-project', 'sub'), [allowedRoot]),
        true
      );
      // Sibling prefix bypass must be rejected
      assert.equal(isPathWithinAllowedRoots(siblingRoot, [allowedRoot]), false);
      // Traversal outside allowed root must be rejected
      assert.equal(
        isPathWithinAllowedRoots(path.join(allowedRoot, '..', 'user-home-evil'), [allowedRoot]),
        false
      );
      assert.equal(isPathWithinAllowedRoots('', [allowedRoot]), false);
      assert.equal(isPathWithinAllowedRoots('bad\0path', [allowedRoot]), false);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('wires allowedWorkspaceRoots, workspace:pickFolder registration, and cli:start cwd validation in main.ts', () => {
    assert.match(mainSrc, /const allowedWorkspaceRoots = new Set<string>\(\[path\.resolve\(os\.homedir\(\)\)\]\)/);
    assert.match(mainSrc, /function resolveSafeWorkspaceDir[\s\S]*?isPathWithinAllowedRoots\(resolved,\s*allowedWorkspaceRoots\)/);
    assert.match(mainSrc, /'workspace:pickFolder'[\s\S]*?allowedWorkspaceRoots\.add\(picked\)/);
    assert.match(mainSrc, /'cli:start'[\s\S]*?resolveSafeWorkspaceDir\(cwd\)/);
    assert.match(mainSrc, /'shell:openPath'[\s\S]*?isPathWithinAllowedRoots\(resolvedTarget,/);
    assert.match(mainSrc, /'export:webBdm'[\s\S]*?resolveSafeWorkspaceDir\(outDir\)/);
    assert.match(mainSrc, /'export:flutterBdm'[\s\S]*?resolveSafeWorkspaceDir\(outDir\)/);
    assert.match(mainSrc, /'export:electronApp'[\s\S]*?resolveSafeWorkspaceDir\(outDir\)/);
  });
});
