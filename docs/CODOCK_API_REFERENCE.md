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
| `codock.ui.setStyle(id: string, prop: string, value: string): void` | 요소의 CSS 속성을 동적으로 변경합니다. |
| `codock.ui.addClass(id: string, className: string): void` | 요소에 CSS 클래스를 추가합니다. |
| `codock.ui.removeClass(id: string, className: string): void` | 요소에서 CSS 클래스를 제거합니다. |
| `codock.ui.onClick(id: string, handler: () => void \| Promise<void>): void` | 클릭 이벤트 핸들러를 등록합니다. |
| `codock.ui.onChange(id: string, handler: (value: string) => void \| Promise<void>): void` | 입력 값 변경 이벤트 핸들러를 등록합니다. |

### 1.2 알림 · 시간 · 네트워크 · 클립보드
- `codock.toast(message: string, level?: 'info' | 'success' | 'warn' | 'error'): void`
- `codock.now(format?: 'time' | 'date' | 'datetime' | 'iso'): string`
- `codock.net.fetchJson<T>(url: string, init?: RequestInit): Promise<T>`
- `codock.net.fetchText(url: string, init?: RequestInit): Promise<string>`
- `codock.os.clipboardSet(text: string): Promise<void>`
- `codock.os.clipboardGet(): Promise<string>`

---

## 2. Bo-dock BDM SDK v2.0 API (`bodock-web` / `bodock-flutter`)

`*.web.BDM` (Tier-3) 및 `*.flutter.BDM` (Tier-2) 모듈에서 사용할 수 있는 공식 Bo-dock API입니다. 로컬 프리뷰에서는 자동으로 Mock 데이터가 반환됩니다.

### 2.1 권한 매트릭스 (`Bodock-store` PR 자동 심사 정책)
| 구분 | 권한 목록 | Tier-3 (`web.BDM`) PR 정책 | Tier-2 (`flutter.BDM`) PR 정책 |
| :--- | :--- | :---: | :---: |
| **안전 로컬 권한** | `storage`, `theme`, `toast` | **자동 머지 (`auto-merge`)** | 관리자 리뷰 (`needs-maintainer-review`) |
| **공개 API 권한** | `school`, `neis`, `timetable`, `kv` | 관리자 리뷰 (`needs-maintainer-review`) | 관리자 리뷰 (`needs-maintainer-review`) |
| **금지 특권 권한** | `auth`, `fs`, `net`, `os.*`, `sys.*`, `ipc`, `crypto`, `zip` 등 | **자동 반려 (`REJECT`)** | **자동 반려 (`REJECT`)** |

### 2.2 API 상세
- **학교 프로필** (`permission: "school"`):
  - `await codock.school.getProfile(): Promise<SchoolProfile>` (`schoolId`, `schoolName`, `grade`, `classNo`, `mode`)
- **NEIS 급식 · 학사일정** (`permission: "neis"`):
  - `await codock.neis.getMeal({ offsetDays?: number, ymd?: string }): Promise<MealResult>`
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

`bodock-flutter` 프로젝트에서는 타이핑 코딩 기본 언어가 **Dart (`main.dart`)**입니다.
- `Widget buildApp(BuildContext context)` — 메인 앱 화면 진입점
- `Widget buildWidget(BuildContext context)` — 홈 위젯 진입점 (위젯 별도 설계 시 자동 생성)
- Bo-dock 커널 바인딩: `BodockKernel.toast(...)`, `BodockKernel.kvGet(...)`, `BodockKernel.kvSet(...)`, `BodockKernel.getTodayMeals()`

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
| `export_target` | 지정한 타깃(`web-bdm`, `flutter-bdm`, `electron`)으로 즉시 빌드/패키징 | `target`, `platforms?` |
