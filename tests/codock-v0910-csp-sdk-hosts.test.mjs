import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('firebase.json CSP connect-src allows official lang and adds SDK registry hosts on both Codock hosting targets', () => {
  const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
  const targets = ['codock-edit-753210', 'codock-by-jiwho'];
  for (const target of targets) {
    const hosting = fb.hosting.find((h) => h.target === target);
    assert.ok(hosting, `hosting target ${target} must exist`);
    const catchAll = hosting.headers.find((h) => h.source === '**');
    assert.ok(catchAll, `catch-all headers must exist on ${target}`);
    const csp = catchAll.headers.find((h) => h.key === 'Content-Security-Policy-Report-Only');
    assert.ok(csp, `CSP header must exist on ${target}`);
    assert.ok(csp.value.includes('https://lang.sdks.codock.753210.xyz'), `${target} CSP must allow lang.sdks.codock.753210.xyz`);
    assert.ok(csp.value.includes('https://adds.sdks.codock.753210.xyz'), `${target} CSP must allow adds.sdks.codock.753210.xyz`);
  }
});
