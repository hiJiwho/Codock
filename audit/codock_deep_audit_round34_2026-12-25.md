# Codock 34차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `f9eb081` (PR #175 머지 직후)
- **브랜치**: `feat/codock-round34-audit`
- **범위**: 빌더 컴포넌트·IR 코어 URL/이미지/에셋 보안 (`src/builder/components/index.tsx`, `sdk/ir-core.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R34-01` | `src/builder/components/index.tsx` (`toSafeCssBgUrl`) | **P2** | **수정 완료** | 원본 `url` 대신 `trimmed`(CR/LF 제거 후)를 이스케이프하도록 교정하고, 비문자열 입력 및 잔여 제어문자(`\u0000-\u001f`, `\u007f`)를 거부하도록 보강했습니다. 기존 개행 제거 계약은 그대로 유지합니다. |
| `CDK-R34-02` | `src/builder/components/index.tsx` (`readDroppedAssetRef`, `toSafeImgSrc`, `CodockImage`) | **P2** | **수정 완료** | 드래그 드롭 `parsed.id`/`kind` 문자열 검증을 추가하고, `toSafeImgSrc` 헬퍼를 신설해 `CodockImage`의 `src`에서 `javascript:`/`vbscript:`/`file:`, 비이미지 `data:` URI, 제어문자를 차단했습니다. |
| `CDK-R34-03` | `sdk/ir-core.ts` (`formatBgImageCss`, `safeHtmlImageSrc`, `CodockImage`) | **P2** | **수정 완료** | HTML 렌더러의 배경 이미지 CSS 및 `CodockImage` `src`에서 위험 스킴(`javascript:`/`vbscript:`/`file:`), 비이미지 `data:` URI, 제어문자를 차단하면서 `asset:` 참조 및 정상 이미지 URI는 그대로 허용했습니다. |
| `CDK-R34-04` | `sdk/ir-core.ts` (`codock.ui.setImage`) | **P2** | **수정 완료** | 런타임 심 `setImage`에서 위험 스킴·비이미지 `data:` URI·제어문자를 무시하도록 보강했습니다(템플릿 리터럴 내 정규식 이중 이스케이프 검증 완료). |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **714 / 714 pass** (`134 suites`, `0 fail`, `0 skipped`, `54.9s`)
  - 신규 회귀 테스트: [codock-round34-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round34-audit.test.mjs) (5개 테스트, 실제 함수·`dist-electron/sdk/ir-core.js` 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
