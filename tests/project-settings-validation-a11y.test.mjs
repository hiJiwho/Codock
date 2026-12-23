import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/ProjectSettingsModal.tsx'), 'utf8');

test('ProjectSettingsModal accepts both 3-part and 4-part SemVer and links version hint via aria-describedby', () => {
  const reMatch = src.match(/const SEMVER_RE = (\/[^/]+\/);/);
  assert.ok(reMatch, 'SEMVER_RE must be defined');
  const semverRe = new RegExp(reMatch[1].slice(1, -1));
  assert.equal(semverRe.test('0.9.7'), true);
  assert.equal(semverRe.test('0.1.0.0'), true);
  assert.equal(semverRe.test('1.2'), false);
  assert.equal(semverRe.test('1.2.3.4.5'), false);
  assert.match(src, /id="settings-module-version-hint"/);
  assert.match(src, /aria-describedby=\{!versionValid \? 'settings-module-version-hint' : undefined\}/);
});

test('ProjectSettingsModal validates module ID (empty, leading dot, .. traversal) with aria-invalid and aria-describedby', () => {
  const reMatch = src.match(/const MODULE_ID_RE = (\/[^/]+\/);/);
  assert.ok(reMatch, 'MODULE_ID_RE must be defined');
  const idRe = new RegExp(reMatch[1].slice(1, -1));
  assert.equal(idRe.test('my-bodock-module'), true);
  assert.equal(idRe.test('app_1.0'), true);
  assert.equal(idRe.test(''), false);
  assert.equal(idRe.test('.hidden'), false);
  assert.equal(idRe.test('-dash'), false);
  assert.match(src, /const idValid = MODULE_ID_RE\.test\(trimmedId\) && !trimmedId\.includes\('\.\.'\);/);
  assert.match(src, /aria-invalid=\{!idValid\}/);
  assert.match(src, /aria-describedby=\{!idValid \? 'settings-module-id-hint' : undefined\}/);
});

test('ProjectSettingsModal links project-kind error, widget checkbox label, and hides decorative span grid from screen readers', () => {
  assert.match(src, /aria-invalid=\{Boolean\(conversionError\)\}/);
  assert.match(src, /aria-describedby=\{conversionError \? 'settings-project-kind-error' : undefined\}/);
  assert.match(src, /id="settings-project-kind-error"\s+role="alert"/);
  assert.match(src, /htmlFor="settings-widget-enabled"[\s\S]*id="settings-widget-enabled"/);
  assert.match(src, /className="widget-span-preview"\s+aria-hidden="true"/);
});
