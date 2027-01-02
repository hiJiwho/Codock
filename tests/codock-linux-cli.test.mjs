import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_DIR = path.join(ROOT, 'cli');
const LAUNCHER = path.join(CLI_DIR, 'bin', 'codock');
const INSTALLER = path.join(CLI_DIR, 'install-linux.sh');
const DOC = path.join(CLI_DIR, 'LINUX_CLI.md');
const SHELL_TEST = path.join(CLI_DIR, 'test_linux_cli.sh');
const IS_WINDOWS = process.platform === 'win32';

const NEW_FILES = [
  'cli/bin/codock',
  'cli/install-linux.sh',
  'cli/LINUX_CLI.md',
  'cli/test_linux_cli.sh',
  'tests/codock-linux-cli.test.mjs',
];

// Brand-separation list is assembled at runtime so the literal terms never
// appear in this file either.
const FORBIDDEN = [
  '\uBCF4\uB3C5',
  'bo' + 'dock',
  'bo' + '-' + 'dock',
  'board' + 'est',
  'oo' + 'be',
  'loop' + 'back',
  '\uB8E8\uD504\uBC31',
];

function findForbidden(text) {
  const lower = text.toLowerCase();
  return FORBIDDEN.filter((token) => lower.includes(token.toLowerCase()));
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function hasBuildArtifacts() {
  return (
    fs.existsSync(path.join(ROOT, 'dist-electron', 'electron', 'mcp', 'mcpServer.js')) &&
    fs.existsSync(path.join(ROOT, 'dist-electron', 'sdk', 'surfaces.js')) &&
    fs.existsSync(path.join(ROOT, 'dist-electron', 'sdk', 'sdk-registry-client.js'))
  );
}

function runLauncher(args, env = {}) {
  return spawnSync(LAUNCHER, args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function runInstaller(args) {
  return spawnSync('bash', [INSTALLER, ...args], { encoding: 'utf8' });
}

describe('Codock Linux CLI — files and brand hygiene', () => {
  it('ships the launcher, installer, docs, shell test, and this test file', () => {
    for (const rel of NEW_FILES) {
      assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `${rel} must exist`);
    }
    if (!IS_WINDOWS) {
      for (const rel of ['cli/bin/codock', 'cli/install-linux.sh', 'cli/test_linux_cli.sh']) {
        fs.accessSync(path.join(ROOT, rel), fs.constants.X_OK);
      }
    }
  });

  it('contains zero forbidden brand strings in every file added by this change', () => {
    for (const rel of NEW_FILES) {
      const hits = findForbidden(read(rel));
      assert.deepEqual(hits, [], `${rel} must not contain forbidden strings`);
    }
  });

  it('documents only commands that exist and never advertises a nonexistent export command', () => {
    const doc = read('cli/LINUX_CLI.md');
    for (const cmd of ['codock help', 'codock version', 'codock init', 'codock validate', 'codock build', 'codock pack', 'codock sdk list', 'codock pack-web', 'codock pack-electron', 'codock mcp', 'codock edit']) {
      assert.ok(doc.includes(cmd), `LINUX_CLI.md must document ${cmd}`);
    }
    assert.ok(!doc.includes('codock export'), 'LINUX_CLI.md must not document a command that does not exist');
    assert.ok(read('cli/test_linux_cli.sh').includes('codock init'));
  });
});

describe('Codock Linux CLI — launcher on POSIX', () => {
  it('prints help for help / --help / no arguments without forbidden strings', (t) => {
    if (IS_WINDOWS) return t.skip('bash launcher tests run on POSIX only');
    for (const args of [['help'], ['--help'], []]) {
      const res = runLauncher(args);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /codock init/);
      assert.match(res.stdout, /codock validate/);
      assert.match(res.stdout, /codock build/);
      assert.match(res.stdout, /codock pack/);
      assert.match(res.stdout, /codock sdk list/);
      assert.match(res.stdout, /codock version/);
      assert.deepEqual(findForbidden(res.stdout), []);
    }
  });

  it('prints the package.json version for version / --version', (t) => {
    if (IS_WINDOWS) return t.skip('bash launcher tests run on POSIX only');
    const version = JSON.parse(read('package.json')).version;
    for (const args of [['version'], ['--version']]) {
      const res = runLauncher(args);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout.trim(), `codock ${version}`);
      assert.deepEqual(findForbidden(res.stdout), []);
    }
  });

  it('rejects Node.js older than 22 with a clear message', (t) => {
    if (IS_WINDOWS) return t.skip('bash launcher tests run on POSIX only');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-node-guard-'));
    try {
      const fakeNode = path.join(tmp, 'node');
      fs.writeFileSync(fakeNode, '#!/usr/bin/env bash\nif [ "${1:-}" = "--version" ]; then echo "v20.18.1"; exit 0; fi\nexit 1\n', { mode: 0o755 });
      const projectDir = path.join(tmp, 'never-created');
      const res = runLauncher(['init', projectDir, '--json'], { CODOCK_NODE: fakeNode });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /22/);
      assert.equal(fs.existsSync(projectDir), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('returns exit 1 for an unknown command', (t) => {
    if (IS_WINDOWS) return t.skip('bash launcher tests run on POSIX only');
    const res = runLauncher(['definitely-not-a-codock-command']);
    assert.equal(res.status, 1);
  });

  it('runs init / validate / build through the launcher when dist-electron is built', (t) => {
    if (IS_WINDOWS) return t.skip('bash launcher tests run on POSIX only');
    if (!hasBuildArtifacts()) return t.skip('dist-electron not built (run npm run build:electron)');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-linux-cli-'));
    try {
      const projectDir = path.join(tmp, 'proj');
      const initRun = runLauncher(['init', projectDir, '--json']);
      assert.equal(initRun.status, 0, initRun.stderr);
      const initJson = JSON.parse(initRun.stdout);
      assert.equal(initJson.ok, true);
      assert.equal(initJson.schemaVersion, 3);
      assert.equal(fs.existsSync(path.join(projectDir, 'codock.project.json')), true);

      const validateRun = runLauncher(['validate', projectDir, '--json']);
      assert.equal(validateRun.status, 0, validateRun.stderr);
      assert.equal(JSON.parse(validateRun.stdout).ok, true);

      const badDir = path.join(tmp, 'bad');
      fs.mkdirSync(badDir, { recursive: true });
      fs.writeFileSync(path.join(badDir, 'codock.project.json'), '{ not valid json', 'utf8');
      const badRun = runLauncher(['validate', badDir, '--json']);
      assert.equal(badRun.status, 2);
      assert.equal(JSON.parse(badRun.stdout).ok, false);

      const outDir = path.join(tmp, 'out');
      const buildRun = runLauncher(['build', projectDir, '--out', outDir, '--json']);
      assert.equal(buildRun.status, 0, buildRun.stderr);
      const manifest = JSON.parse(buildRun.stdout);
      assert.equal(manifest.ok, true);
      assert.equal(manifest.separatedSurfaces, true);
      assert.equal(fs.existsSync(path.join(outDir, 'main', 'index.html')), true);
      assert.equal(fs.existsSync(path.join(outDir, 'main', 'app.js')), true);
      assert.equal(fs.existsSync(path.join(outDir, 'build-manifest.json')), true);

      const badPack = runLauncher(['pack', projectDir, '--target', 'not-a-target', '--json']);
      assert.equal(badPack.status, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Codock Linux CLI — install-linux.sh on POSIX', () => {
  it('supports --dry-run without touching the prefix, then links into a custom --prefix', (t) => {
    if (IS_WINDOWS) return t.skip('bash installer tests run on POSIX only');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-install-'));
    try {
      const dryPrefix = path.join(tmp, 'dry', 'prefix');
      const dry = runInstaller(['--dry-run', '--prefix', dryPrefix]);
      assert.equal(dry.status, 0, dry.stderr);
      assert.match(dry.stdout, /\[dry-run\]/);
      assert.match(dry.stdout, /ln -sfn/);
      assert.equal(fs.existsSync(dryPrefix), false);

      const prefix = path.join(tmp, 'prefix');
      const install = runInstaller(['--prefix', prefix]);
      assert.equal(install.status, 0, install.stderr);
      const link = path.join(prefix, 'bin', 'codock');
      assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
      assert.equal(fs.realpathSync(link), fs.realpathSync(LAUNCHER));

      const viaSymlink = spawnSync(link, ['help'], { encoding: 'utf8' });
      assert.equal(viaSymlink.status, 0, viaSymlink.stderr);
      assert.match(viaSymlink.stdout, /codock init/);

      const again = runInstaller(['--prefix', prefix]);
      assert.equal(again.status, 0, again.stderr);
      assert.match(again.stdout, /Already installed/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite a regular file without --force and backs it up with --force', (t) => {
    if (IS_WINDOWS) return t.skip('bash installer tests run on POSIX only');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-install-conflict-'));
    try {
      const prefix = path.join(tmp, 'prefix');
      fs.mkdirSync(path.join(prefix, 'bin'), { recursive: true });
      const target = path.join(prefix, 'bin', 'codock');
      fs.writeFileSync(target, 'existing file\n', 'utf8');

      const refused = runInstaller(['--prefix', prefix]);
      assert.notEqual(refused.status, 0);
      assert.equal(fs.lstatSync(target).isSymbolicLink(), false);

      const forced = runInstaller(['--prefix', prefix, '--force']);
      assert.equal(forced.status, 0, forced.stderr);
      assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
      const backups = fs.readdirSync(path.join(prefix, 'bin')).filter((name) => name.startsWith('codock.bak.'));
      assert.equal(backups.length, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('prints usage for --help and exits 2 for an unknown option', (t) => {
    if (IS_WINDOWS) return t.skip('bash installer tests run on POSIX only');
    const help = runInstaller(['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /--prefix/);
    const unknown = runInstaller(['--definitely-unknown']);
    assert.equal(unknown.status, 2);
  });
});
