import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8').replace(/\r\n/g, '\n');

const { isPathWithinAllowedRoots } = require('../dist-electron/electron/securityGuards.js');

describe('CDK-R4-01 (P3): getDefaultOutDir workspaceDir boundary check', () => {
  it('wraps project.workspaceDir with resolveSafeWorkspaceDir inside getDefaultOutDir', () => {
    const fnMatch = mainSrc.match(
      /function getDefaultOutDir\(project:\s*StoredCodockProject\):\s*string\s*\{([\s\S]*?)\n\}/
    );
    assert.ok(fnMatch, 'getDefaultOutDir function must exist in electron/main.ts');
    const body = fnMatch[1];
    assert.match(
      body,
      /path\.join\(resolveSafeWorkspaceDir\(project\.workspaceDir\),\s*'dist-export'\)/,
      'getDefaultOutDir must validate project.workspaceDir with resolveSafeWorkspaceDir before joining dist-export'
    );
    assert.ok(
      !/path\.join\(project\.workspaceDir,\s*'dist-export'\)/.test(body),
      'getDefaultOutDir must not join raw unvalidated project.workspaceDir'
    );
  });

  it('rejects out-of-root workspaceDir paths and allows descendants of allowedWorkspaceRoots', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r4-root-'));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r4-outside-'));
    try {
      const allowedRoots = [tmpRoot];
      const safeChild = path.join(tmpRoot, 'my-proj');
      assert.equal(isPathWithinAllowedRoots(safeChild, allowedRoots), true);
      assert.equal(isPathWithinAllowedRoots(outsideDir, allowedRoots), false);
      assert.equal(
        isPathWithinAllowedRoots(path.resolve(tmpRoot, '..', 'escape'), allowedRoots),
        false
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});
