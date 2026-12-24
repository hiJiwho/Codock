# Codock 14차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `48ba811` (PR #155 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 중점 영역 점검 요약

1. **`sdk/ir-core.ts` 색상/hex/URL/enum props EVC 호환성**
   - **CDK-R14-01 (P2)**: `hexToDartColor`가 3자리(`#fff`, `#0af`) 및 4자리(`#f008`) hex와 비문자열 입력을 처리하지 못해 기본값으로 떨어지던 문제 보완.
   - **CDK-R14-02 (P1)**: `CodockImage` `src`가 `javascript:`, `data:`, `file:`, userinfo 포함 URL, 공백 문자열을 필터링하지 않고 `Image.network(...)`에 그대로 전달하던 문제를 `safeDartImageUrl`(`http:`/`https:` 전용, 호스트명 필수, 제어문자·userinfo 차단, 미허용 시 플레이스홀더 폴백)로 차단.
   - **CDK-R14-03 (P2)**: `CodockSelect` `options`가 중복 값(`A, A, B`)을 제거하지 않아 순환 인덱스가 고정될 수 있던 문제 및 배열 내 콤마(`['one, two', 'three']`)가 분리되던 문제를 배열 지원 + 중복 제거(`Set`)로 해결.
2. **`electron/cli/antigravityBridge.ts`**
   - **CDK-R14-04 (P2)**: 비-shell `else` 분기에서 `validateCliArgs(args)`가 Windows 조건 내부에만 있어 POSIX 경로에서 인자 길이/개수/셸 메타 검증이 누락되던 방어 심층화.
3. **`src/panels/ExportModal.tsx`**
   - `role="dialog"`, `aria-modal`, `role="alert"`, `role="status"`, `aria-busy`, `wordBreak: 'break-word'`, 취소 버튼, 재시도/대체 ZIP/출력 폴더 열기 흐름 모두 양호(신규 P1/P2 없음).

## 2. EVC 실컴파일 매트릭스 결과 (`tools/evc_compiler`)

| 시나리오 | 결과 | `.evc` 크기 | 매직 |
|---|---|---|---|
| `r14_enum_bad_values` (잘못된 `tone`/`variant`/`kind`, 중복·빈·배열 콤마 `options`) | PASS | 786,749 B | `58 56 43 00` |
| `r14_hex_variants` (`#fff`/`#0af`/`112233`/`#80FF0000`/`  #abc  `/`#zzzz`) | PASS | 783,552 B | `58 56 43 00` |
| `r14_image_url_edges` (`javascript:`/`data:`/`file:`/특수문자/`   `) | PASS | 783,648 B | `58 56 43 00` |

**결과: 3 / 3 PASS**

## 3. 티켓 요약 (`CDK-R14-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R14-01** | P2 | `sdk/ir-core.ts` | `hexToDartColor` 3/4자리 hex 확장 및 비문자열 가드 |
| **CDK-R14-02** | P1 | `sdk/ir-core.ts` | `safeDartImageUrl`로 `CodockImage` `src`를 `http(s):` 전용(제어문자·userinfo 차단)으로 제한 |
| **CDK-R14-03** | P2 | `sdk/ir-core.ts` | `CodockSelect` 배열 `options` 보존 및 중복 제거 |
| **CDK-R14-04** | P2 | `electron/cli/antigravityBridge.ts` | POSIX 직접 `spawn`(`shell: false`) 분기에서 인자 개수(64)·길이(4096) 상한 검증 추가(Windows `cmd.exe` 메타문자 검증 유지) |

## 4. 회귀 테스트
- `tests/codock-round14-audit.test.mjs` 추가 완료.
