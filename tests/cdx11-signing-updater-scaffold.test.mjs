import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

const signingConfig = require(path.join(ROOT, 'scripts/electron-signing-config.cjs'));
const updaterModule = require(path.join(ROOT, 'dist-electron/electron/updater.js'));

describe('CDX-11: Conditional Electron Signing, Notarization & Auto-Update Scaffold', () => {
  it('defaults to unsigned macOS/Windows and disabled publish when no env vars are set', () => {
    const state = signingConfig.resolveSigningAndUpdateState({});
    assert.equal(state.mac.signingEnabled, false);
    assert.equal(state.mac.signingMode, 'unsigned');
    assert.equal(state.mac.identity, null);
    assert.equal(state.mac.notarizeEnabled, false);
    assert.equal(state.win.signingEnabled, false);
    assert.equal(state.win.signingMode, 'unsigned');
    assert.equal(state.updater.publishMode, 'disabled');
    assert.equal(state.updater.publishConfig, null);
    assert.deepEqual(state.warnings, []);

    const cfg = signingConfig.createElectronBuilderConfig({});
    assert.equal(cfg.appId, 'com.bodock.codock');
    assert.equal(cfg.productName, 'Codock Studio');
    assert.equal(cfg.mac.identity, null);
    assert.equal(cfg.mac.notarize, false);
    assert.equal(cfg.mac.hardenedRuntime, true);
    assert.equal(cfg.mac.entitlements, undefined);
    assert.equal(cfg.win.signtoolOptions, undefined);
    assert.equal(cfg.publish, null);
    assert.ok(Array.isArray(cfg.extraResources) && cfg.extraResources[0].from === 'vendor/bin');
  });

  it('enables macOS code signing with entitlements when CSC_LINK + CSC_KEY_PASSWORD are set, and warns if password missing', () => {
    const partial = signingConfig.resolveSigningAndUpdateState({ CSC_LINK: 'base64-cert' });
    assert.equal(partial.mac.signingEnabled, false);
    assert.ok(partial.warnings.some((w) => w.includes('CSC_KEY_PASSWORD')));

    const signedCfg = signingConfig.createElectronBuilderConfig({
      CSC_LINK: 'base64-cert',
      CSC_KEY_PASSWORD: 'secret',
    });
    assert.equal('identity' in signedCfg.mac, false);
    assert.equal(signedCfg.mac.entitlements, 'build/entitlements.mac.plist');
    assert.equal(signedCfg.mac.entitlementsInherit, 'build/entitlements.mac.plist');
    assert.equal(signedCfg.mac.notarize, false);
  });

  it('enables macOS notarization only when signing is active AND Apple API Key or Apple ID credentials are complete', () => {
    // Notarize credentials alone without signing must stay disabled with warning
    const noSigning = signingConfig.resolveSigningAndUpdateState({
      APPLE_ID: 'dev@example.com',
      APPLE_APP_SPECIFIC_PASSWORD: 'app-pw',
      APPLE_TEAM_ID: 'TEAM123456',
    });
    assert.equal(noSigning.mac.notarizeEnabled, false);
    assert.ok(noSigning.warnings.some((w) => w.includes('notarization')));

    // Apple ID mode + signing
    const appleIdCfg = signingConfig.createElectronBuilderConfig({
      CSC_LINK: 'base64-cert',
      CSC_KEY_PASSWORD: 'secret',
      APPLE_ID: 'dev@example.com',
      APPLE_APP_SPECIFIC_PASSWORD: 'app-pw',
      APPLE_TEAM_ID: 'TEAM123456',
    });
    assert.equal(appleIdCfg.mac.notarize, true);

    // App Store Connect API Key mode + signing
    const apiKeyState = signingConfig.resolveSigningAndUpdateState({
      CSC_NAME: 'Developer ID Application: Example',
      APPLE_API_KEY: '/tmp/AuthKey.p8',
      APPLE_API_KEY_ID: 'KEY12345',
      APPLE_API_ISSUER: '00000000-0000-0000-0000-000000000000',
    });
    assert.equal(apiKeyState.mac.signingEnabled, true);
    assert.equal(apiKeyState.mac.notarizeEnabled, true);
    assert.equal(apiKeyState.mac.notarizeAuthMode, 'api-key');
  });

  it('enables Windows signtoolOptions conditionally when WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD are set', () => {
    const partial = signingConfig.resolveSigningAndUpdateState({ WIN_CSC_LINK: 'base64-pfx' });
    assert.equal(partial.win.signingEnabled, false);
    assert.ok(partial.warnings.some((w) => w.includes('WIN_CSC_KEY_PASSWORD')));

    const winCfg = signingConfig.createElectronBuilderConfig({
      WIN_CSC_LINK: 'base64-pfx',
      WIN_CSC_KEY_PASSWORD: 'pw',
      WIN_TIMESTAMP_SERVER: 'https://timestamp.sectigo.com',
      WIN_PUBLISHER_NAME: 'Bo-dock Studio',
    });
    assert.deepEqual(winCfg.win.signtoolOptions, {
      signingHashAlgorithms: ['sha256'],
      rfc3161TimeStampServer: 'https://timestamp.sectigo.com',
      publisherName: ['Bo-dock Studio'],
    });
  });

  it('configures publish only when CODOCK_AUTO_UPDATE_PROVIDER is explicitly set', () => {
    const ghCfg = signingConfig.createElectronBuilderConfig({
      CODOCK_AUTO_UPDATE_PROVIDER: 'github',
    });
    assert.deepEqual(ghCfg.publish, [
      { provider: 'github', owner: 'hiJiwho', repo: 'Codock' },
    ]);

    const genericCfg = signingConfig.createElectronBuilderConfig({
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
      CODOCK_AUTO_UPDATE_URL: 'https://updates.example.com/codock',
    });
    assert.deepEqual(genericCfg.publish, [
      { provider: 'generic', url: 'https://updates.example.com/codock' },
    ]);

    const invalidGeneric = signingConfig.resolveSigningAndUpdateState({
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
    });
    assert.equal(invalidGeneric.updater.publishConfig, null);
    assert.ok(invalidGeneric.warnings.some((w) => w.includes('CODOCK_AUTO_UPDATE_URL')));
  });

  it('keeps electron/updater.ts strictly disabled by default and never enables autoDownload', () => {
    const defaultCfg = updaterModule.resolveUpdaterConfig({}, true);
    assert.equal(defaultCfg.enabled, false);
    assert.equal(defaultCfg.allowAutoDownload, false);
    assert.equal(defaultCfg.allowAutoInstallOnQuit, false);

    const defaultInit = updaterModule.initAutoUpdaterScaffold({ env: {}, isPackaged: true });
    assert.equal(defaultInit.active, false);
    assert.equal(defaultInit.status, 'disabled');

    // Unpackaged dev build stays disabled even if flag is set
    const devInit = updaterModule.initAutoUpdaterScaffold({
      env: { CODOCK_ENABLE_AUTO_UPDATE: '1' },
      isPackaged: false,
    });
    assert.equal(devInit.active, false);
    assert.equal(devInit.status, 'unpackaged-dev');

    // Packaged + opt-in flag: handles missing dependency gracefully without throwing
    const logs = [];
    const missingDep = updaterModule.initAutoUpdaterScaffold({
      env: { CODOCK_ENABLE_AUTO_UPDATE: 'true' },
      isPackaged: true,
      loadElectronUpdater: () => {
        throw new Error('Cannot find module electron-updater');
      },
      logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    });
    assert.equal(missingDep.active, false);
    assert.equal(missingDep.status, 'dependency-missing');

    // Packaged + opt-in + mocked electron-updater: forces autoDownload=false and never calls checkForUpdates
    const fakeAutoUpdater = { autoDownload: true, autoInstallOnAppQuit: true };
    const ready = updaterModule.initAutoUpdaterScaffold({
      env: { CODOCK_ENABLE_AUTO_UPDATE: '1' },
      isPackaged: true,
      loadElectronUpdater: () => ({ autoUpdater: fakeAutoUpdater }),
      logger: { info: () => {}, warn: () => {} },
    });
    assert.equal(ready.active, false);
    assert.equal(ready.status, 'scaffold-ready');
    assert.equal(fakeAutoUpdater.autoDownload, false);
    assert.equal(fakeAutoUpdater.autoInstallOnAppQuit, false);
  });

  it('validates config entrypoint, entitlements plist, package.json, CI workflow, and docs/SIGNING_AND_UPDATES.md', () => {
    // electron-builder.config.cjs loads cleanly
    const prevSilent = process.env.CODOCK_SILENT_SIGNING_BANNER;
    process.env.CODOCK_SILENT_SIGNING_BANNER = '1';
    try {
      const entryCfg = require(path.join(ROOT, 'electron-builder.config.cjs'));
      assert.equal(entryCfg.appId, 'com.bodock.codock');
      assert.equal(entryCfg.mac.notarize, false);
      assert.equal(entryCfg.mac.identity, null);
    } finally {
      if (prevSilent === undefined) delete process.env.CODOCK_SILENT_SIGNING_BANNER;
      else process.env.CODOCK_SILENT_SIGNING_BANNER = prevSilent;
    }

    // build/entitlements.mac.plist exists with required hardened runtime keys
    const plist = fs.readFileSync(path.join(ROOT, 'build/entitlements.mac.plist'), 'utf8');
    assert.ok(plist.includes('<plist version="1.0">'));
    assert.ok(plist.includes('com.apple.security.cs.allow-jit'));
    assert.ok(plist.includes('com.apple.security.cs.allow-unsigned-executable-memory'));

    // package.json keeps version 0.9.8 and wires --config electron-builder.config.cjs + --publish never
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '0.9.8');
    assert.equal(pkg.build, undefined);
    for (const key of ['dist:win', 'dist:mac', 'dist:mac:x64', 'dist:linux']) {
      assert.ok(
        pkg.scripts[key].includes('--config electron-builder.config.cjs'),
        `${key} should pass --config electron-builder.config.cjs`
      );
      assert.ok(
        pkg.scripts[key].includes('--publish never'),
        `${key} must keep --publish never`
      );
    }

    // .github/workflows/build.yml passes optional signing/notarization secrets with unsigned fallback
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/build.yml'), 'utf8');
    assert.ok(wf.includes('secrets.WIN_CSC_LINK'));
    assert.ok(wf.includes('secrets.CSC_LINK'));
    assert.ok(wf.includes('secrets.APPLE_ID'));
    assert.ok(wf.includes('secrets.APPLE_API_KEY'));
    assert.ok(wf.includes("&& 'true' || 'false'"));

    // docs/SIGNING_AND_UPDATES.md covers secrets, activation steps, and required decisions
    const doc = fs.readFileSync(path.join(ROOT, 'docs/SIGNING_AND_UPDATES.md'), 'utf8');
    for (const needle of [
      '지후 결정 필요 사항',
      'Apple Developer',
      'Windows 코드서명 인증서',
      '업데이트 서버',
      'CSC_LINK',
      'CSC_KEY_PASSWORD',
      'APPLE_ID',
      'APPLE_APP_SPECIFIC_PASSWORD',
      'APPLE_TEAM_ID',
      'WIN_CSC_LINK',
      'electron-updater',
      '단계별 활성화 절차',
    ]) {
      assert.ok(doc.includes(needle), `docs/SIGNING_AND_UPDATES.md missing "${needle}"`);
    }
  });
});
