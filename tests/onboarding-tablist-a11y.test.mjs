import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/panels/OnboardingOverlay.tsx'), 'utf8');

test('OnboardingOverlay tablist enforces WAI-ARIA roving tabindex, focus movement, and IME guard', () => {
  assert.match(src, /const tabRefs = useRef<Array<HTMLButtonElement \| null>>\(\[\]\);/);
  assert.match(src, /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/);
  assert.match(src, /goToStep\(nextIndex\);\s*tabRefs\.current\[nextIndex\]\?\.focus\(\);/);
  assert.match(src, /tabIndex=\{active \? 0 : -1\}/);
});

test('OnboardingOverlay links each step tab to the active tabpanel via id, aria-controls, and aria-labelledby', () => {
  assert.match(src, /id=\{`onboarding-step-tab-\$\{step\.id\}`\}/);
  assert.match(src, /aria-controls="onboarding-step-tabpanel"/);
  assert.match(
    src,
    /id="onboarding-step-tabpanel"[\s\S]*role="tabpanel"[\s\S]*aria-labelledby=\{`onboarding-step-tab-\$\{current\.id\}`\}/
  );
});
