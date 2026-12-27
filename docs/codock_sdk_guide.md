# Codock SDK 확장 개발 가이드 (`codock-sdk.json`)

Codock은 스크래치(Scratch) 방식의 **`+ 확장(SDK) 추가`** 기능을 통해 외부 플랫폼(예: Bo-dock, 교내 API, 사내 도구)의 블록·위젯 설정·내보내기 메타데이터를 **선언적 JSON(`codock-sdk.json`)**으로 안전하게 확장할 수 있습니다.

> **보안 원칙**: Codock SDK 확장은 **임의 JavaScript 실행을 완전히 금지**합니다. 원격 `.js` 로드, `eval`, `new Function`, 원격 `<script>` 삽입 없이 순수 JSON 스키마 검증과 안전한 템플릿 치환(`{{ARG}}`)만 수행합니다. 또한 별도의 스토어/마켓플레이스/커뮤니티 UI 없이 사용자가 신뢰하는 **GitHub URL 직접 입력**으로만 불러옵니다.

---

## 1. 빠른 시작 (GitHub URL로 불러오기)

1. 공개(Public) GitHub 저장소 루트에 `codock-sdk.json` 파일을 배치합니다. (참고 샘플: `examples/bodock-sdk/codock-sdk.json`)
2. Codock 스튜디오의 **블록 코딩** 탭(또는 분할 뷰의 블록 패널) 왼쪽 블록함(툴박스) 하단의 **`+ 확장(SDK) 추가`** 버튼을 클릭합니다.
3. 다음 형식 중 하나의 HTTPS GitHub URL을 입력하고 **불러오기**를 누릅니다.
   - 저장소 루트: `https://github.com/<owner>/<repo>` → 자동으로 `https://raw.githubusercontent.com/<owner>/<repo>/HEAD/codock-sdk.json`으로 정규화
   - 브랜치/폴더 지정: `https://github.com/<owner>/<repo>/tree/<branch>/<subdir>` → `.../<subdir>/codock-sdk.json`
   - 파일 직접 지정: `https://github.com/<owner>/<repo>/blob/<branch>/path/codock-sdk.json`
   - Raw URL 직접 지정: `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/codock-sdk.json`
4. 스키마 및 보안 검증을 통과하면:
   - **블록함(툴박스)**에 확장 카테고리와 블록이 즉시 등록됩니다.
   - **AI 컨텍스트(Antigravity 패널)**에 선언적 블록/API 요약이 안전하게 반영됩니다(최대 4 KB).
   - **프로젝트 저장(`.codock.json`) 및 내보내기 메타데이터**에 확장 출처(`id`, `version`, `sourceUrl`)가 기록됩니다.

---

## 2. `codock-sdk.json` 스키마 레퍼런스 (`schemaVersion: 1`)

### 최상위 필드

| 필드 | 필수 | 타입 / 제약 | 설명 |
| --- | :---: | --- | --- |
| `schemaVersion` | 예 | `1` (리터럴) | Codock SDK 매니페스트 스키마 버전 |
| `id` | 예 | `^[a-z0-9][a-z0-9-]{1,63}$` (`sys-`, `mod-` 금지) | 확장 고유 ID (kebab-case) |
| `name` | 예 | 문자열 (1~48자, HTML 태그·제어문자 금지) | 블록함 카테고리에 표시되는 이름 |
| `version` | 예 | SemVer (`1.0.0` 등) | 확장 버전 |
| `description` | 아니오 | 문자열 (최대 240자) | 확장 설명 |
| `author` | 아니오 | 문자열 (1~64자) | 작성자 |
| `color` | 아니오 | `#RRGGBB` | 확장 카테고리 기본 색상 |
| `blocks` | 예 | `CodockSdkBlockDef[]` (1~32개) | 선언적 블록 정의 목록 |
| `widgetSettings` | 아니오 | `CodockSdkWidgetSettingsSchema` | 홈 위젯 기본 크기 및 설정 필드 스키마 |
| `exportTarget` | 아니오 | `CodockSdkExportTargetMeta` | 지원 내보내기 타깃 및 필요 권한 메타데이터 |

### 블록 정의 (`blocks[]`)

| 필드 | 필수 | 설명 |
| --- | :---: | --- |
| `type` | 예 | 반드시 `ext_<id의 하이픈을 언더스코어로 치환>_<이름>` 접두사를 사용해야 합니다. (예: `id: "bodock-sdk"` → `ext_bodock_sdk_get_meal`). 기본 Codock/Blockly 블록 덮어쓰기를 방지합니다. |
| `label` | 예 | Blockly `message0` 형식 문자열 (1~120자). 인자는 `%1`, `%2` ... 로 배치합니다. |
| `category` | 아니오 | 블록함 서브 라벨 (1~32자) |
| `color` | 예 | `#RRGGBB` 블록 색상 |
| `tooltip` | 아니오 | 마우스 호버 툴팁 및 AI 설명 (최대 200자) |
| `shape` | 예 | `"hat"` (이벤트 시작) \| `"statement"` (명령문) \| `"value"` (값 반환) |
| `output` | 아니오 | `shape === "value"`일 때 반환 타입 (`"String"` \| `"Number"` \| `"Boolean"` \| `null`) |
| `args` | 예 | 최대 8개. 각 인자: `name` (`^[A-Z][A-Z0-9_]{0,31}$`), `type` (`"string"` \| `"number"` \| `"boolean"` \| `"dropdown"` \| `"comp_id"` \| `"value"` \| `"statement"`), `default`, `options` (`dropdown`일 때 필수, 최대 24개), `min`/`max` |
| `codeTemplate` | 아니오 | 최대 512자의 선언적 코드 템플릿. `{{ARG_NAME}}` 치환만 지원하며, 문자열/드롭다운/`comp_id`는 `JSON.stringify`, 숫자는 유한 리터럴, 불리언은 `true`/`false`로 안전하게 이스케이프됩니다. |
| `irHint` | 아니오 | `{ targetApi?, dartEquivalent?, summary?, requiresPermission? }` — AI 프롬프트 컨텍스트 및 Flutter 매핑 참고용 순수 메타데이터 |

### 위젯 설정 스키마 (`widgetSettings`)

- `enabled` (`boolean`, 필수)
- `defaultSpanX`, `defaultSpanY`, `minSpanX`, `minSpanY`, `maxSpanX`, `maxSpanY` (`1~6` 정수, `min <= max`)
- `refreshSec` (`0~86400` 유한 숫자)
- `fields[]` (최대 16개): `{ key, label, type: "string" | "number" | "boolean" | "select" | "color", default, options?, min?, max? }`

### 내보내기 타깃 메타데이터 (`exportTarget`)

- `targets` (필수): `["web-bdm", "flutter-bdm", "electron", "flutter-app", "web-deploy"]` 중 1개 이상
- `bdmTier`: `"second"` \| `"third"` (`"system"`, `"first"` 금지)
- `requiredPermissions`: 최대 16개. 웹/BDM 타깃 포함 시 금지 권한(`fs`, `net`, `os`, `ipc`, `sys.*` 등) 자동 차단
- `minCodockVersion`, `minKernelVersion`: SemVer 문자열
- `bridgeProtocol`: 예: `"bodock-ipc-v2"`

---

## 3. 보안 검증 규칙 요약 (`sdk/codock-sdk-extension.ts`)

| 검증 항목 | 적용 규칙 |
| --- | --- |
| 프로토콜 및 호스트 | `https://` 전용, 자격 증명(`user@host`)·포트·쿼리·해시·경로탐색(`..`) 금지, 호스트는 `github.com` / `raw.githubusercontent.com`만 허용 |
| 네트워크 페치 | `redirect: 'error'`, `credentials: 'omit'`, 타임아웃 10초, 스트리밍 바이트 상한 **128 KiB** |
| 크기·개수 상한 | JSON 깊이 ≤ 10, 프로젝트당 확장 ≤ 8개, 확장당 블록 ≤ 32개, 프로젝트 전체 동적 블록 ≤ 128개, 블록당 인자 ≤ 8개 |
| 프로토타입 오염 차단 | 모든 중첩 객체 및 원시 JSON에서 `__proto__`, `constructor`, `prototype` 키 즉시 거부 |
| 실행 가능 키 차단 | `script`, `scripts`, `entry`, `main`, `js`, `code`, `fn`, `handler`, `init`, `generator`, `onload`, `onerror`, `src`, `module`, `eval` 키 금지 |
| `codeTemplate` 정적 검사 | `eval(`, `Function(`, `importScripts(`, `WebAssembly`, `window.*`/`globalThis.*`, `document.write`/`cookie`, `innerHTML`/`outerHTML`, `<script`, `javascript:`, `require(`, `import(`, `process.*`, `child_process` 차단. 비-Electron 타깃에서는 `detectPrivilegedApis()`로 특권 API 추가 차단 |
| 블록 충돌 방지 | 기존 내장 `codock_*` / Blockly 코어 블록 및 타 확장 블록 덮어쓰기 금지 |

---

## 4. 레퍼런스 샘플

저장소의 `examples/bodock-sdk/codock-sdk.json` 파일은 `hiJiwho/bodock-sdk` 공개 저장소에 그대로 배포할 수 있도록 스키마 v1 규칙을 모두 준수하는 Bo-dock 공식 확장 샘플입니다.

---

## 5. Bo-dock 공식 SDK URL 참조 스키마 (Round 69 · `hiJiwho/bodock-sdk`)

보독 공식 SDK 확장 저장소는 **`https://github.com/hiJiwho/bodock-sdk`** 이며, 매니페스트는 저장소 루트의 `codock-sdk.json`입니다. `sdk/codock-sdk-extension.ts`가 아래 참조 스키마를 제공합니다.

```ts
import {
  BODOCK_SDK_REPO_URL,
  BODOCK_SDK_MANIFEST_PATH,
  buildBodockSdkUrlReference,
  normalizeGitHubSdkUrl,
} from './sdk/codock-sdk-extension';

BODOCK_SDK_REPO_URL;          // 'https://github.com/hiJiwho/bodock-sdk'
BODOCK_SDK_MANIFEST_PATH;     // 'codock-sdk.json'
buildBodockSdkUrlReference(); // { id: 'bodock-sdk', repoUrl, ref: 'HEAD', manifestPath, manifestUrl }
// manifestUrl: https://raw.githubusercontent.com/hiJiwho/bodock-sdk/HEAD/codock-sdk.json
```

| 필드 | 값 | 규칙 |
| --- | --- | --- |
| `id` | `bodock-sdk` | 확장 ID (소문자 영숫자·하이픈, `sys-`/`mod-` 금지) |
| `repoUrl` | `https://github.com/hiJiwho/bodock-sdk` | HTTPS · `github.com`만 허용 |
| `ref` | `HEAD`(기본) 또는 브랜치/태그 | `^[A-Za-z0-9._-]{1,128}$`(`.`/`..` 금지), 잘못된 값은 `HEAD` 폴백 |
| `manifestPath` | `codock-sdk.json` | 고정 경로 |
| `manifestUrl` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/<ref>/codock-sdk.json` | `normalizeGitHubSdkUrl(BODOCK_SDK_REPO_URL)` 결과와 일치 |

블록 툴박스의 `+ 확장(SDK) 추가`에 `https://github.com/hiJiwho/bodock-sdk`를 입력하면 위 스키마로 정규화·검증·로드됩니다. 저장소가 아직 없거나 비공개이면 HTTP 404 오류가 표시됩니다.

### 5.1 라이브 vs 전환 예정 URL 매핑 (2026-12-27)

`hiJiwho/bodock-sdk` 저장소는 아직 미생성(권한 대기)이며, Bodock 리포 안의 SDK 파일이 지금 바로 접근 가능한 실제 URL입니다.

| 자산 | 라이브(지금 동작) `BODOCK_SDK_LIVE_RAW_BASE` | 전환 예정 `BODOCK_SDK_PLANNED_RAW_BASE` |
| --- | --- | --- |
| bundle | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js` |
| module | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.mjs` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.mjs` |
| types | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.d.ts` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.d.ts` |
| cli | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-cli.mjs` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-cli.mjs` |

```ts
import { resolveBodockSdkAssetUrls } from './sdk/codock-sdk-extension';
const urls = resolveBodockSdkAssetUrls();
urls.live.bundle;     // https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js
urls.planned.bundle;  // https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js
```

---

## 6. Round 79 — 공식 SDK 규격(`CODOCK_SDK_SPEC`)과 플랫폼 블록

2026-12-27 Round 79부터 전체 SDK 규격은 [`docs/CODOCK_SDK_SPEC.md`](./CODOCK_SDK_SPEC.md)로 확정되었습니다.

- **플랫폼 선언**: 블록마다 `platform: "common" | "web" | "flutter"`을 지정합니다.
  - `common` — Web(`codeTemplate`, TS/JS)과 Flutter(`dartCodeTemplate`, Dart)에서 모두 보이며, 스튜디오 모드에 따라 코드가 자동 변환됩니다.
  - `web` — Web 스튜디오 전용 (Flutter에서 자동 숨김). `dartCodeTemplate` 지정 금지.
  - `flutter` — Flutter 스튜디오 전용 (Web에서 자동 숨김). `codeTemplate` 지정 금지, `dartCodeTemplate`(또는 `irHint.dartEquivalent`) 필수.
- **최소 샘플**: `samples/codock-sdk-sample/` (공통 블록 1개 + Web 전용 블록 1개 + 매니페스트 + 레지스트리 엔트리 + README)
- **스토어 PR 제출**: `sdks.codock.753210.xyz/registry.json` — 공식 엔트리 `bodock-sdk`, `microbit`, `spike-prime`, `arduino`(로드맵)
- **모델 API**: `sdk/studio-mode.ts`(스튜디오 모드·레이아웃·플랫폼 필터·TS↔Dart 렌더), `sdk/library-blockify.ts`(라이브러리 즉석 블록화), `sdk/sdk-registry.ts`(레지스트리 검증)
