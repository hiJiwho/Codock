# Codock Studio & Bo-dock SDK v2.0 API 명세서

이 문서는 **Codock Studio**에서 앱/모듈을 개발할 때 사용하는 **Codock UI API**, **Bo-dock BDM SDK v2.0 API**, **Electron Node.js API**, **BDM 2nd(Dart) 매핑**, 그리고 **MCP 연동 시 사용 가능한 API**를 정리한 공식 명세서입니다.

---

## 1. Codock UI & 공용 유틸리티 API (`codock.*`)

모든 타깃(`electron-app`, `bodock-web`, `bodock-flutter`)에서 공통으로 사용할 수 있는 기본 API입니다.

### 1.1 UI 조작 (`codock.ui`)
UI 빌더(Craft.js) 또는 직접 작성한 HTML의 `id` (`compId`)를 기준으로 요소를 제어합니다.

| 메서드 | 설명 |
| :--- | :--- |
| `codock.ui.getText(id: string): string` | 요소의 텍스트 내용을 가져옵니다. |
| `codock.ui.setText(id: string, text: string): void` | 요소의 텍스트 내용을 변경합니다. |
| `codock.ui.getValue(id: string): string` | `input` / `textarea` / `select`의 현재 값을 가져옵니다. |
| `codock.ui.setValue(id: string, value: string): void` | 입력 요소의 값을 설정합니다. |
| `codock.ui.setVisible(id: string, visible: boolean): void` | 요소의 표시/숨김 상태를 전환합니다. |
| `codock.ui.setProgress(id: string, pct: number): void` | 진행률 바(`<progress>` 또는 `div`)의 진행률(0~100%)을 설정합니다. |
| `codock.ui.setBg(id: string, color: string): void` | 요소의 배경색(`backgroundColor`)을 변경합니다. |
| `codock.ui.setImage(id: string, url: string): void` | `<img>`의 `src` 또는 요소의 `backgroundImage`를 변경합니다. |
| `codock.ui.setStyle(id: string, prop: string, value: string): void` | 요소의 CSS 속성을 동적으로 변경합니다. |
| `codock.ui.addClass(id: string, className: string): void` | 요소에 CSS 클래스를 추가합니다. |
| `codock.ui.removeClass(id: string, className: string): void` | 요소에서 CSS 클래스를 제거합니다. |
| `codock.ui.onClick(id: string, handler: () => void \| Promise<void>): void` | 클릭 이벤트 핸들러를 등록합니다. |
| `codock.ui.onChange(id: string, handler: (value: string) => void \| Promise<void>): void` | 입력 값 변경 이벤트 핸들러를 등록합니다. |
| `codock.ui.close(): Promise<void>` | 현재 모듈 창 닫기를 요청합니다. (Bo-dock WebView 연동) |

### 1.2 알림 · 시간 · 네트워크 · OS · 이벤트
- `codock.toast(message: string, level?: 'info' | 'success' | 'warn' | 'error'): void`
- `codock.alert(message: string): void` — 팝업 경고창 표시
- `codock.delay(ms: number): Promise<void>` — 지정 밀리초(ms) 대기
- `codock.now(format?: 'time' | 'date' | 'datetime' | 'iso'): string`
- `codock.net.fetchJson<T>(url: string, init?: RequestInit): Promise<T>`
- `codock.net.fetchText(url: string, init?: RequestInit): Promise<string>`
- `codock.net.jsonPick(jsonOrObj: unknown, key: string): string` — JSON 문자열/객체에서 점(`.`) 경로 키 값 추출
- `codock.os.clipboardSet(text: string): Promise<void>`
- `codock.os.clipboardGet(): Promise<string>`
- `codock.os.openUrl(url: string): void` — 외부 브라우저/새 탭으로 URL 열기
- `codock.module.open(moduleId: string, params?: Record<string, unknown>): Promise<void>` — 다른 Bo-dock 모듈 실행
- `codock.event.emit(topic: string, payload?: unknown): void` — 모듈 내부/전역 이벤트 발행
- `codock.event.on(topic: string, handler: (payload: unknown) => void | Promise<void>): () => void` — 이벤트 구독 (해제 함수 반환)

> **권장 (크로스 타깃 호환)**: 원시 JS `fetch()`는 `.flutter.BDM`(`dart_eval`/`flutter_eval`) 변환 대상이 아니므로, 3개 타깃에서 동작하는 앱은 `codock.net.fetchJson` / `codock.net.fetchText` 또는 `codock.dual` 패턴을 사용하세요. 또한 `codock.ui.setBg`, `setImage`, `setStyle`은 Web/Electron에서는 DOM 스타일을 즉시 반영하지만, `.flutter.BDM`에서는 안전한 진단 로그(`print`) no-op으로 축소됩니다.

---

## 2. Bo-dock BDM SDK v2.0 API (`bodock-web` / `bodock-flutter`)

`*.web.BDM` (Tier-3) 및 `*.flutter.BDM` (Tier-2) 모듈에서 사용할 수 있는 공식 Bo-dock API입니다. 로컬 프리뷰에서는 자동으로 Mock 데이터가 반환됩니다.

### 2.1 권한 매트릭스 (`Bodock-store` PR 자동 심사 정책)
| 구분 | 권한 목록 | Tier-3 (`web.BDM`) PR 정책 | Tier-2 (`flutter.BDM`) PR 정책 |
| :--- | :--- | :---: | :---: |
| **안전 로컬 권한** | `storage`, `theme`, `toast` | **자동 머지 (`auto-merge`)** | 관리자 리뷰 (`needs-maintainer-review`) |
| **공개 API 권한** | `school`, `neis`, `timetable`, `kv` | 관리자 리뷰 (`needs-maintainer-review`) | 관리자 리뷰 (`needs-maintainer-review`) |
| **금지 특권 권한** | `auth`, `cloud-core`, `class-messaging`, `store.ab`, `pen.engine`, `webview`, `fs`, `net`, `zip`, `crypto`, `ipc`, `os.*`, `sys.*`, `sys-*` | **자동 반려 (`REJECT`)** | **자동 반려 (`REJECT`)** |

**추가 Store PR 필수 규칙 (`Bodock-store/scripts/validate_pr.mjs` v3 기준):**
- `id`: 영문 소문자·숫자·하이픈(kebab-case) 2~64자 (`^[a-z0-9][a-z0-9-]{1,63}$`), 예약 접두사(`sys-`, `mod-`) 금지
- `tier`: 외부 PR은 `"second"` 또는 `"third"`만 허용 (`"system"`, `"first"` 및 `"required": true` 자동 반려)
- `url`: 미지정(`undefined`) 시 선택 사항이며, 모든 티어에서 `url`을 지정하는 경우 인증정보·제어 문자가 없는 유효한 `https://` URL이어야 함
- `widget` / `widgets`: `system` 티어에서 위젯 활성화 금지; `defaultSpanX/Y`, `minSpanX/Y`, `maxSpanX/Y`는 `1~6` 정수, `min <= max`, `refreshSec >= 0`, `widgets[].id` 중복 금지 및 kebab-case 필수
- `modes`: 지정 시 `"classroom" | "teacher" | "student"` 중 하나 이상의 비어있지 않은 배열이어야 함

### 2.2 API 상세
- **학교 프로필** (`permission: "school"`):
  - `await codock.school.getProfile(): Promise<SchoolProfile>` (`schoolId`, `schoolName`, `grade`, `classNo`, `mode`)
- **NEIS 급식 · 학사일정** (`permission: "neis"`):
  - `await codock.neis.getMeal({ offsetDays?: number, ymd?: string }): Promise<MealResult>`
    - 라이브 Bo-dock SDK v2.0.0 시그니처(단일 진실원): `{ offsetDays: 0 }` (오늘 기준 오프셋) 또는 `{ ymd: 'YYYYMMDD' }` 사용 (`{ schoolName, date }` 레거시 시그니처 사용 금지)
  - `await codock.neis.getTodayMeals(): Promise<string[]>`
  - `await codock.neis.getMonthMeals({ year?: number, month?: number }): Promise<MonthMealsResult>`
  - `await codock.neis.getSchedule({ year?: number, month?: number }): Promise<ScheduleResult>`
- **시간표** (`permission: "timetable"`):
  - `await codock.timetable.getToday({ offset?, grade?, classNo?, weekday? }): Promise<TimetableDayResult>`
  - `await codock.timetable.getWeek({ offset?, grade?, classNo? }): Promise<TimetableWeekResult>`
- **샌드박스 KV 저장소** (`permission: "kv"`):
  - `await codock.kv.get<T>(key: string): Promise<T | null>`
  - `await codock.kv.set<T>(key: string, value: T): Promise<void>`
  - `await codock.kv.remove(key: string): Promise<void>`
- **로컬 스토리지** (`permission: "storage"`):
  - `await codock.storage.get<T>(key: string)` / `set(key, value)` / `remove(key)` / `clear()`
- **테마** (`permission: "theme"`):
  - `await codock.theme.get(): Promise<BodockTheme>` (`mode`, `accentColor`, `backgroundColor`, `cardColor`, `textColor` 등)
- **홈 위젯 런타임** (`codock.widget`):
  - `codock.widget.id: string` / `codock.widget.isWidgetMode: boolean`
  - `codock.widget.getSize(): BodockWidgetSize` (`spanX`, `spanY`, `sizeClass`: `'micro' | 'small' | 'medium' | 'large'`)
  - `codock.widget.onResize(cb: (size) => void): () => void`
  - `await codock.widget.openApp(params?: Record<string, unknown>)`
  - `await codock.widget.requestRefresh()`

---

## 3. Electron 데스크톱 전용 Node.js API (`electron-app`)

노트북 앱(`electron-app`) 타깃에서만 활성화되는 Node.js 브리지 API입니다. (BDM Store 제출 시 금지됨)

- `await codock.node.readFile(filePath: string): Promise<string>` — 로컬 파일 읽기
- `await codock.node.writeFile(filePath: string, content: string): Promise<void>` — 로컬 파일 쓰기
- `await codock.node.exec(command: string): Promise<{ stdout: string; stderr: string; code: number }>` — 쉘 명령 실행
- `codock.node.platform(): string` — OS 플랫폼 문자열 (`win32`, `darwin`, `linux`)

---

## 4. BDM 2nd (Flutter `dart_eval`) 코딩 가이드

> **참고 (준비 중)**: `.flutter.BDM` 패키징은 `dart_eval` `module.evc` 컴파일러(`CODOCK_EVC_COMPILER`)가 필요하여 기본 환경에서는 **준비 중(비활성)**으로 표시됩니다. 활성화하려면 컴파일러 설치 후 `CODOCK_EVC_COMPILER` 환경변수에 실행 파일 경로를 설정하고(Windows 예: `setx CODOCK_EVC_COMPILER C:\path\to\evc-compiler.exe`) **Codock Studio를 재시작**하세요. 외부 바이너리 없이도 `tools/evc_compiler` 내장 컴파일러와 Flutter SDK(`flutter` 실행 파일이 `FLUTTER_ROOT` 또는 `PATH`에 있어야 함)가 준비되어 있으면 자동으로 인식되며, 첫 실행 전 `tools/evc_compiler`에서 `flutter pub get`(네트워크 필요)으로 의존성을 받아 두어야 합니다. 지금은 Bo-dock 모듈 배포에 `.web.BDM`을, Flutter 빌드에는 독립 앱(`*-flutter-app.zip`)을 이용해 주세요.

`bodock-flutter` 프로젝트에서는 타이핑 코딩 기본 언어가 **Dart (`main.dart`)**입니다.
- `Widget buildApp(BuildContext context)` — 메인 앱 화면 진입점
- `Widget buildWidget(Map<String, dynamic> params)` — 홈 위젯 진입점 (위젯 별도 설계 시 자동 생성, `manifest.hasWidget = true`)
- Bo-dock 커널 바인딩: `BodockKernel.toast(...)`, `BodockKernel.kvGet(...)`, `BodockKernel.kvSet(...)`, `BodockKernel.getTodayMeals()`
- 에셋 제한: `.flutter.BDM`은 현재 인라인 바이너리 에셋(`project.assets`)을 번들하지 않으며, 내보내기 시 경고로 제외된 에셋 목록을 알립니다. `CodockImage`에는 외부 HTTPS URL을 사용해 주세요.

---

## 5. MCP 연동 시 사용 가능한 API (Tools)

Codock Studio 내장 MCP 서버(로컬 HTTP 또는 Cloudflare Tunnel, Bearer Token 인증)를 외부 AI(Antigravity, Claude, Cursor 등)에 연결하면 아래 도구를 호출할 수 있습니다.

| MCP Tool 이름 | 설명 | 주요 파라미터 |
| :--- | :--- | :--- |
| `get_project_info` | 프로젝트 메타데이터(id, name, version, projectKind, widget 설정 등) 조회 | 없음 |
| `read_ui_tree` | 메인 화면의 Craft.js 직렬화 UI JSON 트리 조회 | 없음 |
| `update_ui_tree` | 메인 화면의 Craft.js UI JSON 트리 수정 및 스튜디오 실시간 반영 | `uiJson: string` |
| `read_widget_ui_tree` | 홈 위젯 전용 Craft.js UI JSON 트리 조회 | 없음 |
| `update_widget_ui_tree` | 홈 위젯 전용 Craft.js UI JSON 트리 수정 및 실시간 반영 | `widgetUiJson: string` |
| `read_code` | 프로젝트의 TypeScript(`ts`), Dart(`dart`), HTML(`html`), CSS(`css`) 소스 조회 | `language: 'ts' \| 'dart' \| 'html' \| 'css'` |
| `write_code` | 프로젝트의 소스 코드 수정 및 스튜디오 실시간 반영 | `language`, `code: string` |
| `list_components` | 현재 UI 캔버스에 배치된 컴포넌트 `compId` 및 타입 목록 반환 | 없음 |
| `get_api_reference` | 본 `CODOCK_API_REFERENCE.md` 명세 전문 반환 | 없음 |
| `validate_store_pr` | 현재 프로젝트의 Bo-dock Store PR 규칙(권한/티어/매니페스트) 사전 검증 | 없음 |
| `update_manifest` | 프로젝트 메타데이터(이름, 버전, 작성자, 설명, 권한, 위젯 설정 등) 수정 | `name?`, `version?`, `author?`, `description?`, `permissions?`, `widgetEnabled?` 등 |
| `export_bdm` | 현재 프로젝트를 `*.web.BDM` 또는 `*.flutter.BDM` 패키지로 내보내기 | `target?: 'web' \| 'flutter'`, `outPath?` |
| `export_electron` | 현재 프로젝트를 Electron 독립 앱 패키지로 내보내기 | `platforms?`, `outPath?` |
| `get_cloud_status` | Google Drive 클라우드 동기화 및 로그인 상태 조회 | 없음 |
