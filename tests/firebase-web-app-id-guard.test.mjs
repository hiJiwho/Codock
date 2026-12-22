import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CODOCK_APP_ID = '1:502474443872:web:78b5911745c2be2b19c705';
const FORBIDDEN_IDS = [
  '4fca703c21ce8e3719c705', // deprecated Bo-dock Web (unassigned)
  '4c400aea1557e15519c705', // Bo-dock main web app
];

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-electron' || entry.name === '.git') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

test('Codock repo contains zero references to Bo-dock main or deprecated Bo-dock Web app IDs', () => {
  const targets = [
    ...walkFiles(path.join(ROOT, 'src')),
    ...walkFiles(path.join(ROOT, 'sdk')),
    ...walkFiles(path.join(ROOT, 'public')),
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'firebase.json'),
    path.join(ROOT, '.firebaserc'),
  ].filter((p) => fs.existsSync(p));

  const violations = [];
  for (const file of targets) {
    const content = fs.readFileSync(file, 'utf8');
    for (const id of FORBIDDEN_IDS) {
      if (content.includes(id)) {
        violations.push(`${path.relative(ROOT, file)} contains ${id}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('Codock googleDriveSync declares canonical codock Firebase Web App ID and passes app=codock', () => {
  const content = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
  assert.ok(content.includes(`export const CODOCK_FIREBASE_WEB_APP_ID = '${CODOCK_APP_ID}';`));
  assert.ok(content.includes("export const CODOCK_FIREBASE_HOSTING_SITE = 'codock-by-jiwho';"));
  assert.ok(content.includes("app: 'codock'"));
});
