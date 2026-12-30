# Codock v2 UX 개편 & Codock CLI 명세 (`feat/codock-v2-ux-and-cli`)

## 1. 좌측 단일 내비게이션 전환 (W1)

- 기존 수평 `<header className="studio-topbar">` 설계줄을 제거해 캔버스/에디터의 세로 작업 공간을 확보했습니다. (Electron 환경의 `customTitleBar`는 유지됩니다.)
- 좌측 내비게이션 레일(`data-testid="codock-left-nav"`)과 접이식 프로젝트·화면·스튜디오 드로어(`data-testid="codock-left-drawer"`)로 주내비를 단일화했습니다.
  - **작업 모드 탭 (`role="tablist"`, `aria-orientation="vertical"`)**: `1. UI 설계`, `2. 블록 코딩`, `3. TS 코드`, `분할` — 단축키(`Ctrl/Cmd+1~4`), IME 조합 가드(`isComposing || keyCode === 229`), `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Home`/`End` 포커스 동기화를 유지합니다.
  - **스튜디오/레이아웃 제어**: `StudioModeBar`(Web/Flutter, 클래식/Figma, Export 타깃 배지, 프로토타입 토글, 라이브러리→블록)를 좌측 드로어에 통합했습니다.
  - **반응형**: 1000~1280px 랩톱에서는 좌측 드로어가 기본 접힘·오버레이 모드로 동작하여 3패널 UI 빌더와 겹치지 않습니다.

---

## 2. `surfaces` 스키마 및 자동 마이그레이션 (W2)

- `CODOCK_PROJECT_SCHEMA_VERSION`이 `2` → **`3`**으로 상향되었습니다 (`sdk/project-resilience.ts`, `sdk/surfaces.ts`).
- `CodockProject.surfaces` 구조:

```ts
export type CodockSurfaceKind = 'main' | 'widget' | 'screen';

export interface CodockSurface {
  id: string;        // 'main' | 'widget' | /^[a-z][a-z0-9_-]{0,47}$/
  name: string;
  kind: CodockSurfaceKind;
  uiJson: string;
  tsCode?: string;
  blocksXml?: string;
  dartCode?: string;
  customHtml?: string;
  customCss?: string;
}

export interface CodockProjectSurfaces {
  widget: CodockSurface | null;
  main: CodockSurface;
  screens: Array<CodockSurface & { kind: 'screen' }>;
}
```

- **하위 호환 자동 마이그레이션 (`ensureProjectSurfaces` / `migrateAndSanitizeProject`)**:
  - 기존 v1/v2 프로젝트의 `uiJson`/`tsCode`/`blocksXml`/`dartCode`/`customHtml`/`customCss`는 `surfaces.main`으로 이전됩니다.
  - `widgetEnabled` 또는 `widgetUiJson`이 있는 경우 `surfaces.widget`으로 분리되며, **메인 화면의 `tsCode`는 위젯으로 복사되지 않습니다**(`tsCode: ''`).
  - 저장 시 기존 최상위 필드(`uiJson`, `widgetUiJson`, `tsCode` 등)도 동기화되어 하위 호환성을 유지합니다.
- **위젯 vs 메인 빌드/프리뷰 완전 분리**:
  - `extractMainOnlyProject(project)`: 위젯 UI·코드를 제거한 메인+서브 화면 전용 투영.
  - `extractWidgetOnlyProject(project)`: 메인 UI·코드·서브 화면을 제거한 위젯 전용 투영.
  - `webBdmExporter`, `web-bdm-browser`, `electronExporter`, `PreviewPane`, `codock build` 모두 분리된 산출물(`index.html`/`app.js` vs `widget.html`/`widget.js`)을 생성합니다.

---

## 3. 멀티 화면(서브 스크린) 지원 (W3)

- 좌측 패널의 `ScreenManagerPanel`에서 서브 화면 **추가 · 이름 변경 · 복제 · 삭제 · 전환**을 지원합니다.
- **`main` 화면 보호**: `deleteProjectScreen(project, 'main')`은 항상 실패(`ok: false`)를 반환하며 메인 화면 삭제를 금지합니다.
- **화면 간 이동 (`navigateScreen`)**:
  - Blockly 블록: `codock_navigate_screen` → `codock.navigateScreen?.("<screenId>")`
  - SDK 런타임: `codock.navigateScreen(id)` / `window.navigateScreen(id)` / `codock.getCurrentScreen()`
  - UI 설계 인스펙터: `CodockButton` 선택 시 `클릭 시 이동할 화면` 드롭다운(`data-testid="codock-inspector-navigate-screen"`)으로 `data-navigate-screen` 속성 지정.
  - 미리보기(`PreviewPane`)와 웹/BDM/Electron 익스포트 모두 `innerHTML` 없이 안전한 DOM 표시 전환(`[data-codock-screen]`)으로 동작합니다.

---

## 4. Codock CLI v2 (`cli/codock-cli.mjs`) (W5)

`package.json`의 `bin.codock`은 `./cli/codock-cli.mjs`를 가리키며 Node 22+ 내장 모듈만 사용합니다. 기존 `sdk/codock-cli.mjs` 명령(`pack-web`, `pack-web-deploy`, `pack-flutter`, `pack-electron`, `mcp`, `edit`)은 그대로 유지·위임됩니다.

| 명령어 | 설명 | 주요 옵션 |
|---|---|---|
| `codock init [dir]` | v3 `codock.project.json` (`surfaces` 포함) 초기화 | `--json` |
| `codock validate [dir]` | 프로젝트·`surfaces`·BDM 매니페스트 검증 | `--json` |
| `codock build [dir]` | `main/`과 `widget/`을 완전 분리하여 정적 번들 빌드 | `--out <dir>`, `--json` |
| `codock pack [dir] --target <t>` | 타깃별 패키징 (`web-bdm`, `flutter-bdm`, `electron`, `web-deploy`) | `--target`, `--out <dir>`, `--platforms`, `--json` |
| `codock sdk list` | 2리포 공식 레지스트리(`lang`/`ext`) 조회·배지·경계 라벨 표시 | `--lang`, `--ext`, `--offline`, `--json`, `--lang-registry-file`, `--ext-registry-file` |

### 종료 코드 (Exit Code)

| 코드 | 의미 |
|---|---|
| `0` | 성공 |
| `1` | 사용법 또는 런타임 오류 (알 수 없는 명령/타깃 등) |
| `2` | 검증 실패 (프로젝트 파일 누락, JSON/Craft IR 오류, 매니페스트 오류) |
| `3` | SDK 레지스트리 또는 네트워크/로컬 레지스트리 파일 로드 실패 |

### 설치본 패키징 (`asarUnpack`)

`scripts/electron-signing-config.cjs`의 `files`에 `cli/**/*`를 포함하고, `asarUnpack`으로 `cli/**/*` · `dist-electron/**/*` · `sdk/**/*`와 CLI가 `require()`하는 프로덕션 npm 의존성(`jszip`과 그 전이 의존성, `typescript`)을 `app.asar` 밖으로 노출합니다. 일반 `node`(예: Bodock 인스톨러가 설치한 `codock` 래퍼)는 `app.asar` 내부를 읽을 수 없으므로, 설치된 Codock Studio 앱에서 CLI를 실행할 때는 다음 경로를 사용합니다.

- Windows/Linux: `<설치 폴더>/resources/app.asar.unpacked/cli/codock-cli.mjs`
- macOS: `Codock Studio.app/Contents/Resources/app.asar.unpacked/cli/codock-cli.mjs`

`cli/codock-cli.mjs`는 `__dirname` 기준 `../dist-electron`(컴파일된 SDK·Electron 모듈)과 `../sdk/codock-cli.mjs`(레거시 위임 명령)를 찾으므로, 두 디렉터리도 같은 `app.asar.unpacked/` 트리에 함께 노출됩니다. 또한 일반 `node`의 모듈 탐색은 `app.asar` 내부 `node_modules`에 닿지 않으므로, CLI 모듈이 런타임에 `require()`하는 `node_modules/jszip`(전이 의존성 포함)과 `node_modules/typescript`도 `app.asar.unpacked/node_modules/`로 함께 노출됩니다. `init`·`validate`·`build`·`pack`·`sdk list`와 레거시 `pack-web*`·`pack-flutter`·`pack-electron`·`mcp` 명령이 설치본의 `app.asar.unpacked/`만으로 동작합니다. `dist/**`(웹 에디터 번들)는 asar 안에 남으므로 레거시 `codock edit`의 로컬 웹 UI 서빙은 개발 체크아웃에서 실행합니다.

---

## 5. 보독/독립앱 플랫폼 경계 불변식 & SDK 스토어 배선 (W6)

- **언어 SDK (`lang` 5종: `electron`, `flutter`, `html-ts`, `java`, `python-cef`)**: `requiresBodockSdk: false` · 라벨 **`독립 앱 · BodockSDK 미사용`** — BodockSDK API 사용 금지.
- **확장 SDK (`ext` 2종: `flutter-bdm`, `web-bdm`)**: `requiresBodockSdk: true` · 라벨 **`보독 모듈 · BodockSDK 사용`**.
- **신뢰 배지**: 공식 1st-party 스타터만 `공식 검증됨`, 서드파티는 강제 `미검증` 강등.
- 좌측 내비게이션 탭(`data-testid="codock-left-nav-sdk-store"`)에서 `SdkStorePanel`을 열어 `createSdkRegistryClient()`로 실시간 동기화·필터·새로고침·오프라인 폴백을 사용할 수 있습니다.
