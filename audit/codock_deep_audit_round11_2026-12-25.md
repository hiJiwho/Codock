# Codock 11차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `2bc7842` (PR #152 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 중점 영역 점검 요약

1. **`sdk/ir-core.ts` HTML/스크립트 주입 경계 + `sdk/web-bdm-browser.ts`·`ts-transpiler-browser.ts`**
   - **CDK-R11-03 (P2)**: `buildWebBdmWidgetHtml`의 인라인 `window.__BODOCK_MODULE_ID__` JSON 직렬화에 `U+2028`/`U+2029` 라인 구분자 이스케이프 추가(기존 `<` → `\u003c`와 함께 방어).
   - `escapeHtml`, `escapeInlineStyle`, `escapeInlineScript`, `inlineHtmlAssets`, `assembleLivePreviewHtml`, `assembleWebBundleFiles` 전반 양호.
2. **`sdk/flutter-pubspec.ts`, `sdk/preview-scenarios.ts`, `sdk/bdm-manifest.ts`, `sdk/titlebar-spec.ts`, `sdk/starter-templates.ts`**
   - `sanitizeDartPackageName` 예약어/숫자 접두 처리, `formatYamlScalar`의 `U+2028`/`U+2029` 이스케이프 등 양호(신규 P1/P2 없음).
3. **`electron/securityGuards.ts`, `electron/cli/antigravityBridge.ts`, `electron/updater.ts`, `electron/preload-preview.ts`, `electron/mcp/tunnelManager.ts`**
   - **CDK-R11-01 (P2)**: `electron/updater.ts`의 `CODOCK_AUTO_UPDATE_URL`(`feedUrl`)에 `sanitizeUpdaterFeedUrl` 적용 — `https:` 스킴 필수, 제어문자·embed userinfo 차단(미만족 시 `null`).
   - **CDK-R11-02 (P2)**: `electron/cli/antigravityBridge.ts`의 `resolveAntigravityBinary`가 `fs.existsSync(c)` 대신 `fs.statSync(c).isFile()`을 확인해 디렉터리 오인식 방지, `killAll()` 내 중복 `this.sessions.delete(id)` 제거.
   - `securityGuards.ts`, `preload-preview.ts`, `tunnelManager.ts` 전반 양호.
4. **`src/panels/AssetStudioPanel.tsx`, `OnboardingOverlay.tsx`, `ProjectSettingsModal.tsx`, `exportResultHelpers.ts`**
   - `exportResultHelpers.ts` 플랫폼 화이트리스트 및 요청 ID 생성, 클립보드/오류 가드 양호(신규 P1/P2 없음).
5. **EVC 추가 위젯/로직 실컴파일 매트릭스 (`tools/evc_compiler`)**
   - 4 / 4 PASS (`XVC\0` = `58 56 43 00`).
   - 기존 픽스처 `bridge-e2e-app.flutter.BDM`(`ElevatedButton(` 4개), `smoke-app.flutter.BDM`(`ElevatedButton(` 1개) 정상 렌더 및 `XVC\0` 매직 회귀 확인 완료.

## 2. EVC 실컴파일 매트릭스 결과 (`tools/evc_compiler`)

| 시나리오 | 결과 | `.evc` 크기 | 매직 |
|---|---|---|---|
| `r11_all_canonical_widgets` (12종 정식 위젯 전체) | PASS | 791,315 B | `58 56 43 00` |
| `r11_codock_select_cycle` (`CodockSelect` 순환 + `onChange`) | PASS | 783,901 B | `58 56 43 00` |
| `r11_korean_emoji_strings` (한글+이모지 리터럴/토스트) | PASS | 784,157 B | `58 56 43 00` |
| `r11_widget_ir_custom` (`widget_ir.json` 홈 위젯) | PASS | 787,688 B | `58 56 43 00` |

**결과: 4 / 4 PASS**

## 3. 티켓 요약 (`CDK-R11-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R11-01** | P2 | `electron/updater.ts` | `CODOCK_AUTO_UPDATE_URL`에 `https:` 전용·userinfo/제어문자 차단 검증(`sanitizeUpdaterFeedUrl`) 적용 |
| **CDK-R11-02** | P2 | `electron/cli/antigravityBridge.ts` | `resolveAntigravityBinary` `isFile()` 검증 강화 및 `killAll()` 중복 `delete` 제거 |
| **CDK-R11-03** | P2 | `sdk/ir-core.ts` | `buildWebBdmWidgetHtml` 인라인 `moduleId` JSON의 `U+2028`/`U+2029` 이스케이프 추가 |

## 4. 회귀 테스트
- `tests/codock-round11-audit.test.mjs` 추가 완료.
