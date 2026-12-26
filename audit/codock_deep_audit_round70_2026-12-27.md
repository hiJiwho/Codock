# Codock Studio Round 70 Deep Audit Report (2026-12-27) — in progress

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@429e7c32f5dd460e0465885b0f4072b36315f98d` (PR #211 + #212 / Round 69, `1,366/1,366 PASS`, 165 suites, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round70-r69-03j-isolation`
- **Test Baseline**: `1,366 / 1,366` PASS (165 suites)

## Round 70 Findings & Fixes

| ID | 심각도 | 대상 파일 | 핵심 결함 | 조치 내역 |
| --- | --- | --- | --- | --- |
| `CDK-R70-01` | P2 (테스트 격리) | `tests/codock-round69-deep-audit.test.mjs` (`CDK-R69-03j`) | `TunnelEditorServer` 생성 시 `serveDir`를 생략해 기본 `<repo>/dist/index.html`을 참조 → **`npm run build` 후 `npm test` 순서**로 실행하면(특히 실기 macOS `Mb macOS 26` 16차 검증에서 관측) `status.serveReady`가 `true`가 되어 `assert.equal(status.serveReady, false)` 실패(`true !== false`). CI는 `npm test` → `npm run build` 순서라 통과해 잡히지 않았음. | `CDK-R69-03j`에서 빈 임시 디렉토리(`path.join(tmpDir, 'empty-dist')`)를 만들어 `serveDir`로 **명시** → 빌드 순서와 무관하게 `serveReady === false` 결정적. `serveDir` 존재+`index.html` 있음(`serveReady === true`)은 `CDK-R69-03f`, 누락된 serveDir의 503 응답은 `CDK-R69-03g`가 각각 명시적 `serveDir`로 검증. |

- 보고: `npm run build`로 생성된 `dist/index.html`이 있는 상태에서 수정 전 `CDK-R69-03j`가 `true !== false`로 재현됨을 확인, 수정 후 동일 조건에서 PASS 및 전체 `1,366 / 1,366` PASS.
