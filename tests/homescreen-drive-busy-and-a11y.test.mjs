import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');

test('HomeScreen guards Drive refresh and Drive project cards with disabled and aria-busy while driveBusy', () => {
  assert.match(
    src,
    /disabled=\{driveBusy\}\s+aria-busy=\{driveBusy\}\s+onClick=\{onRefreshDrive\}/,
  );
  assert.match(
    src,
    /disabled=\{driveBusy\}\s+aria-busy=\{driveBusy\}[\s\S]*?onClick=\{\(\) => onOpenDriveProject\(file\)\}/,
  );
});

test('HomeScreen links Electron-only template web notices via id and aria-describedby and names project input', () => {
  assert.match(
    src,
    /id="codock-project-name"\s+name="projectName"/,
  );
  assert.match(
    src,
    /aria-describedby=\{showWebOnlyWarning \? `codock-home-template-\$\{tpl\.id\}-web-notice` : undefined\}/,
  );
  assert.match(
    src,
    /id=\{`codock-home-template-\$\{tpl\.id\}-web-notice`\}\s+data-testid=\{`codock-home-template-\$\{tpl\.id\}-web-notice`\}/,
  );
});
