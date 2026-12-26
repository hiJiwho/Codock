import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const onboardingPath = path.resolve(process.cwd(), 'src/panels/OnboardingOverlay.tsx');
const src = fs.readFileSync(onboardingPath, 'utf8');

test('OnboardingOverlay dismisses on backdrop click while inner modal-card stops propagation', () => {
  const backdropIdx = src.indexOf('data-testid="codock-onboarding-modal"');
  assert.ok(backdropIdx >= 0, 'onboarding backdrop element should exist');
  const backdropSlice = src.slice(backdropIdx - 60, backdropIdx + 160);
  assert.match(backdropSlice, /className="modal-backdrop"/);
  assert.match(src, /const backdropProps = useBackdropDismiss\(handleSkip\);/);
  assert.match(backdropSlice, /\{\.\.\.backdropProps\}/);

  const cardIdx = src.indexOf('className="modal-card onboarding-modal-card"');
  assert.ok(cardIdx >= 0, 'onboarding modal-card should exist');
  const cardSlice = src.slice(cardIdx, cardIdx + 450);
  assert.match(cardSlice, /onClick=\{\(e\)\s*=>\s*e\.stopPropagation\(\)\}/);
});

test('OnboardingOverlay guards handleFinish and handleSkip against duplicate invocations', () => {
  assert.match(src, /const\s+settledRef\s*=\s*useRef\(false\)/);
  const finishIdx = src.indexOf('const handleFinish = () =>');
  const skipIdx = src.indexOf('const handleSkip = () =>');
  assert.ok(finishIdx >= 0 && skipIdx > finishIdx);

  const finishBody = src.slice(finishIdx, skipIdx);
  assert.match(finishBody, /if\s*\(settledRef\.current\)\s*return;/);
  assert.match(finishBody, /settledRef\.current\s*=\s*true;/);

  const skipBody = src.slice(skipIdx, skipIdx + 240);
  assert.match(skipBody, /if\s*\(settledRef\.current\)\s*return;/);
  assert.match(skipBody, /settledRef\.current\s*=\s*true;/);
});

test('OnboardingOverlay progressbar exposes aria-valuetext with step title', () => {
  const progIdx = src.indexOf('role="progressbar"');
  assert.ok(progIdx >= 0, 'progressbar should exist');
  const progSlice = src.slice(progIdx, progIdx + 320);
  assert.match(progSlice, /aria-valuenow=\{stepIndex \+ 1\}/);
  assert.match(progSlice, /aria-valuetext=\{`\$\{stepIndex \+ 1\} \/ \$\{ONBOARDING_STEPS\.length\} — \$\{current\.title\}`\}/);
});
