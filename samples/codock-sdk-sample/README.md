# 코독 SDK 샘플 (`samples/codock-sdk-sample/`)

코독 호환 SDK(`codock-sdk.json`, `schemaVersion: 1`)의 **최소 동작 샘플**입니다.
공통 블록 1개와 Web 전용 블록 1개가 들어 있어, 스튜디오 모드(Web ↔ Flutter)에 따른
블록 필터링과 언어 자동 변환을 바로 확인할 수 있습니다.

| 파일 | 역할 |
| --- | --- |
| `codock-sdk.json` | 코독이 그대로 불러오는 SDK 매니페스트 (블록 2개 + 내보내기 메타데이터) |
| `registry-entry.json` | `sdks.codock.753210.xyz/registry.json` PR 제출용 엔트리 예시 |
| `README.md` | 이 문서 |

전체 규격은 [`docs/CODOCK_SDK_SPEC.md`](../../docs/CODOCK_SDK_SPEC.md)를 참고하세요.

## 블록 구성

| 블록 타입 | 플랫폼 | 스튜디오 표시 | 코드 |
| --- | --- | --- | --- |
| `ext_codock_sdk_sample_show_toast` | `common` | Web · Flutter 모두 | Web `codock.toast({{MESSAGE}}, "info");` / Flutter `codock.toast({{MESSAGE}}, 'info');` |
| `ext_codock_sdk_sample_web_copy_text` | `web` | Web 전용 (Flutter에서 숨김) | `navigator.clipboard.writeText({{TEXT}});` |

### 1. 공통 블록 (`platform: "common"`)

- `codeTemplate`(Web/TS)과 `dartCodeTemplate`(Flutter/Dart)을 **둘 다** 선언합니다.
- 코독은 현재 스튜디오 모드에 맞는 템플릿을 골라 인자(`{{ARG}}`)를 선언적으로 치환합니다.
  `eval`, `new Function`, 원격 스크립트는 사용하지 않습니다.
- 문자열 인자는 JS에서는 `JSON.stringify` 방식으로, Dart에서는 작은따옴표 리터럴로 안전하게 이스케이프됩니다.
- `dartCodeTemplate`이 없으면 `irHint.dartEquivalent`가 Flutter 코드로 대체 사용됩니다.

### 2. 전용 블록 (`platform: "web"` / `platform: "flutter"`)

- Web 전용 블록은 Flutter 스튜디오에서 블록함에서 자동으로 숨겨집니다. (반대도 동일)
- Web 전용 블록에는 `dartCodeTemplate`/`irHint.dartEquivalent`를 넣을 수 없고,
  Flutter 전용 블록에는 `codeTemplate`을 넣을 수 없습니다. (검증기가 즉시 거부)
- Flutter 전용 블록은 `dartCodeTemplate` 또는 `irHint.dartEquivalent`가 반드시 필요합니다.

## 코독에서 불러오기

1. 이 폴더를 공개 GitHub 저장소 루트에 올립니다. (예: `https://github.com/<owner>/codock-sdk-sample`)
2. 코독 스튜디오 **블록 코딩** 탭 → 블록함 하단 **`+ 확장(SDK) 추가`** →
   `https://github.com/<owner>/codock-sdk-sample` 입력 → **불러오기**
3. Web 스튜디오에서는 블록 2개가 모두 보이고, Flutter 스튜디오로 전환하면
   `ext_codock_sdk_sample_web_copy_text`가 숨겨집니다.

## 레지스트리 제출

같은 내용을 `hiJiwho/Codock-sdk-store`의 `registry.json`에 엔트리로 추가해 PR을 올리면
`https://sdks.codock.753210.xyz` 스토어에 등재됩니다.
`registry-entry.json`이 그대로 제출 스키마를 따르며, `manifestUrl`은 `repoUrl`과 `ref`에서
계산한 `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/codock-sdk.json`과 일치해야 합니다.

## 검증

```js
const { validateCodockSdkManifest } = require('./sdk/codock-sdk-extension');
validateCodockSdkManifest(require('./samples/codock-sdk-sample/codock-sdk.json'));
// → { valid: true, errors: [], manifest: { ... } }
```
