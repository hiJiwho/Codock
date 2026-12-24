import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const WORKFLOW_SRC = fs.readFileSync(path.join(ROOT, '.github/workflows/build.yml'), 'utf8');

describe('CI build.yml npm cache & workflow_dispatch Hosting deploy guard', () => {
  it('enables cache: npm on every actions/setup-node@v4 step', () => {
    const setupNodeCount = (WORKFLOW_SRC.match(/uses:\s*actions\/setup-node@v4/g) || []).length;
    const npmCacheCount = (WORKFLOW_SRC.match(/cache:\s*'npm'/g) || []).length;
    assert.ok(setupNodeCount >= 4, `expected at least 4 setup-node steps, found ${setupNodeCount}`);
    assert.equal(
      npmCacheCount,
      setupNodeCount,
      'every actions/setup-node@v4 step must enable cache: npm'
    );
  });

  it('gates Firebase Hosting deploy strictly behind workflow_dispatch deploy_hosting=true and Codock-only targets', () => {
    assert.ok(
      WORKFLOW_SRC.includes('deploy_hosting:') &&
        WORKFLOW_SRC.includes("if: github.event_name == 'workflow_dispatch' && inputs.deploy_hosting"),
      'deploy-hosting job must be strictly gated on workflow_dispatch + inputs.deploy_hosting'
    );
    assert.ok(
      WORKFLOW_SRC.includes('hosting:codock-edit-753210,hosting:codock-by-jiwho'),
      'deploy-hosting must target only Codock Firebase Hosting targets'
    );
    assert.ok(
      WORKFLOW_SRC.includes('FIREBASE_TOKEN'),
      'deploy-hosting must require FIREBASE_TOKEN secret'
    );
  });

  it('uploads codock-web-bdm, codock-web-deploy.zip, and Windows desktop artifacts and runs tests on Windows', () => {
    assert.ok(
      WORKFLOW_SRC.includes('name: codock-web-bdm') && WORKFLOW_SRC.includes('path: release/codock.web.BDM'),
      'build.yml must upload codock-web-bdm artifact'
    );
    assert.ok(
      WORKFLOW_SRC.includes('name: codock-web-deploy') && WORKFLOW_SRC.includes('path: release/codock-web-deploy.zip'),
      'build.yml must package and upload codock-web-deploy.zip artifact'
    );
    assert.ok(
      WORKFLOW_SRC.includes('name: codock-${{ matrix.os_label }}') &&
        WORKFLOW_SRC.includes('release/*.exe') &&
        WORKFLOW_SRC.includes('release/*.zip'),
      'build.yml must upload Windows Electron installer/zip artifacts'
    );
    assert.ok(
      WORKFLOW_SRC.includes("if: matrix.cf_target == 'win'") && WORKFLOW_SRC.includes('run: npm test'),
      'build.yml must run npm test on Windows CI'
    );
  });
});
