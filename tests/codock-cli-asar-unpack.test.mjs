import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules, createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

const signingConfig = require(path.join(ROOT, 'scripts/electron-signing-config.cjs'));

// electron-builder evaluates `files` / `asarUnpack` with minimatch-style globs
// relative to the app directory. This mirrors the `dir/**/*` + exact-file forms
// the builder config uses.
function globToRegExp(glob) {
  const source = glob
    .replace(/^\.\//, '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/\*/g, '.+')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${source}$`);
}

function matchesAny(patterns, relPath) {
  return patterns.some((pattern) => !pattern.startsWith('!') && globToRegExp(pattern).test(relPath));
}

const REQUIRED_FILES = ['dist/**/*', 'dist-electron/**/*', 'cli/**/*', 'sdk/**/*', 'package.json'];
const REQUIRED_ASAR_UNPACK = ['cli/**/*', 'dist-electron/**/*', 'sdk/**/*'];

// Modules loaded at runtime by `cli/codock-cli.mjs` (v2 commands) and by its
// legacy delegate `sdk/codock-cli.mjs`, resolved from `app.asar.unpacked/`.
const CLI_RUNTIME_DEPS = [
  'cli/codock-cli.mjs',
  'sdk/codock-cli.mjs',
  'dist-electron/sdk/surfaces.js',
  'dist-electron/sdk/bdm-manifest.js',
  'dist-electron/sdk/ir-core.js',
  'dist-electron/sdk/project-resilience.js',
  'dist-electron/sdk/web-bdm-browser.js',
  'dist-electron/sdk/sdk-registry-client.js',
  'dist-electron/sdk/sdk-trust-policy.js',
  'dist-electron/sdk/tunnel-shell.js',
  'dist-electron/electron/mcp/mcpServer.js',
  'dist-electron/electron/mcp/tunnelManager.js',
  'dist-electron/electron/cli/tunnelEditorServer.js',
  'dist-electron/electron/exporters/irTranspiler.js',
  'dist-electron/electron/exporters/webBdmExporter.js',
  'dist-electron/electron/exporters/flutterBdmExporter.js',
  'dist-electron/electron/exporters/electronExporter.js',
];

const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
// `electron` is only required when `process.versions.electron` is set (inside
// the Electron main process); plain Node never loads it.
const ELECTRON_ONLY_EXTERNALS = new Set(['electron']);

// Walk CommonJS `require('...')` edges from the CLI entry modules and collect
// bare package specifiers that plain Node must resolve from
// `app.asar.unpacked/node_modules/`.
function collectReachableExternals(entryRelativePaths) {
  const seen = new Set();
  const externals = new Set();
  const stack = entryRelativePaths.map((rel) => path.join(ROOT, rel));
  while (stack.length > 0) {
    const abs = stack.pop();
    if (seen.has(abs)) continue;
    seen.add(abs);
    const source = fs.readFileSync(abs, 'utf8');
    for (const match of source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const id = match[1];
      if (id.startsWith('node:') || NODE_BUILTINS.has(id)) continue;
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(abs), id);
        const resolved = [base, `${base}.js`, path.join(base, 'index.js')].find(
          (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        );
        if (resolved) stack.push(resolved);
        continue;
      }
      if (!ELECTRON_ONLY_EXTERNALS.has(id)) externals.add(id);
    }
  }
  return externals;
}

function packageClosure(rootPackages) {
  const seen = new Set();
  const stack = [...rootPackages];
  while (stack.length > 0) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    const pkgJsonPath = path.join(ROOT, 'node_modules', name, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) continue;
    seen.add(name);
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    for (const dep of Object.keys(pkg.dependencies || {})) stack.push(dep);
  }
  return seen;
}

describe('Codock CLI packaging — asarUnpack exposure for installed app', () => {
  it('ships cli/**/* inside app.asar files and keeps the existing payload patterns', () => {
    const cfg = signingConfig.createElectronBuilderConfig({});
    assert.ok(Array.isArray(cfg.files), 'files must be an array');
    for (const pattern of REQUIRED_FILES) {
      assert.ok(cfg.files.includes(pattern), `files must include ${pattern}`);
    }
    assert.ok(matchesAny(cfg.files, 'cli/codock-cli.mjs'), 'cli/codock-cli.mjs must be packaged');
    assert.ok(matchesAny(cfg.files, 'dist-electron/sdk/surfaces.js'));
    assert.ok(matchesAny(cfg.files, 'sdk/codock-cli.mjs'));
    assert.ok(matchesAny(cfg.files, 'package.json'));
  });

  it('unpacks cli/, dist-electron/ and sdk/ outside app.asar for plain Node execution', () => {
    const cfg = signingConfig.createElectronBuilderConfig({});
    assert.ok(Array.isArray(cfg.asarUnpack) && cfg.asarUnpack.length > 0, 'asarUnpack must be configured');
    for (const pattern of REQUIRED_ASAR_UNPACK) {
      assert.ok(cfg.asarUnpack.includes(pattern), `asarUnpack must include ${pattern}`);
    }
    for (const rel of CLI_RUNTIME_DEPS) {
      assert.ok(
        fs.existsSync(path.join(ROOT, rel)),
        `${rel} must exist (run \`npm run build:electron\` before tests)`
      );
      assert.ok(matchesAny(cfg.asarUnpack, rel), `${rel} must be unpacked from app.asar`);
    }
    // package.json intentionally stays inside app.asar (Electron loads it normally).
    assert.equal(matchesAny(cfg.asarUnpack, 'package.json'), false);
  });

  it('cli/codock-cli.mjs resolves every module it requires relative to its own directory', () => {
    const cliSource = fs.readFileSync(path.join(ROOT, 'cli/codock-cli.mjs'), 'utf8');
    assert.match(cliSource, /const REPO_ROOT = path\.resolve\(__dirname, '\.\.'\);/);
    assert.match(cliSource, /const DIST_ELECTRON = path\.join\(REPO_ROOT, 'dist-electron'\);/);
    assert.match(cliSource, /const DIST_SDK = path\.join\(DIST_ELECTRON, 'sdk'\);/);
    assert.match(cliSource, /const LEGACY_CLI_PATH = path\.join\(REPO_ROOT, 'sdk', 'codock-cli\.mjs'\);/);

    const cfg = signingConfig.createElectronBuilderConfig({});
    const referenced = new Set();
    for (const match of cliSource.matchAll(/path\.join\(DIST_SDK,\s*'([^']+)'\)/g)) {
      referenced.add(`dist-electron/sdk/${match[1]}`);
    }
    for (const match of cliSource.matchAll(/path\.join\(DIST_ELECTRON_APP,\s*'([^']+)'(?:,\s*'([^']+)')?\)/g)) {
      referenced.add(`dist-electron/electron/${match[1]}${match[2] ? `/${match[2]}` : ''}`);
    }
    assert.ok(referenced.size >= 10, `expected to find CLI module requires, got ${referenced.size}`);
    for (const rel of referenced) {
      assert.ok(
        fs.existsSync(path.join(ROOT, rel)),
        `${rel} referenced by cli/codock-cli.mjs must exist after build:electron`
      );
      assert.ok(
        matchesAny(cfg.asarUnpack, rel),
        `${rel} referenced by cli/codock-cli.mjs must be listed for asarUnpack`
      );
    }
  });

  it('unpacks every npm production dependency the CLI modules require at runtime', () => {
    const cfg = signingConfig.createElectronBuilderConfig({});
    // Start from the compiled modules the CLI and its legacy delegate load via
    // path.join(REPO_ROOT, ...), then follow every CommonJS require edge.
    const externals = collectReachableExternals([
      'dist-electron/electron/mcp/mcpServer.js',
      'dist-electron/electron/cli/tunnelEditorServer.js',
      'dist-electron/electron/mcp/tunnelManager.js',
      'dist-electron/electron/exporters/irTranspiler.js',
      'dist-electron/electron/exporters/webBdmExporter.js',
      'dist-electron/electron/exporters/flutterBdmExporter.js',
      'dist-electron/electron/exporters/electronExporter.js',
      'dist-electron/sdk/web-bdm-browser.js',
      'dist-electron/sdk/tunnel-shell.js',
      'dist-electron/sdk/surfaces.js',
      'dist-electron/sdk/bdm-manifest.js',
      'dist-electron/sdk/ir-core.js',
      'dist-electron/sdk/project-resilience.js',
      'dist-electron/sdk/sdk-registry-client.js',
      'dist-electron/sdk/sdk-trust-policy.js',
    ]);
    assert.ok(externals.has('jszip'), 'CLI exporter modules require jszip');
    assert.ok(externals.has('typescript'), 'CLI transpiler modules require typescript');

    const closure = packageClosure([...externals]);
    assert.ok(closure.size >= externals.size);
    for (const pkgName of closure) {
      assert.ok(
        matchesAny(cfg.asarUnpack, `node_modules/${pkgName}/package.json`),
        `node_modules/${pkgName} must be unpacked so plain Node can require() it from app.asar.unpacked/`
      );
    }
  });
});
