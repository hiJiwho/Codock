# Codock Linux CLI

Codock Studio 저장소에 포함된 `codock` CLI를 Linux에서 바로 실행할 수 있게 묶은 런처·설치 스크립트·테스트 안내서입니다.
런처(`cli/bin/codock`)는 Node.js 22+를 확인한 뒤 기존 `cli/codock-cli.mjs`를 그대로 실행합니다. CLI 본체의 명령·옵션·종료 코드는 `cli/codock-cli.mjs`와 `sdk/codock-cli.mjs` 구현을 그대로 따릅니다.

## 요구 사항

- Linux (bash 4+, `readlink`, `ln` 등 coreutils)
- Node.js **22 LTS 이상** (런처가 실행 전에 버전을 검사)
- Codock 저장소 체크아웃 (기본 경로: `<repo>/cli/`)
- `init`·`validate`·`build`·`pack`·`sdk list`·호환 명령은 Electron/SDK 빌드 산출물(`dist-electron/`)이 필요합니다. 최초 1회 저장소 루트에서 실행하세요:

```bash
npm install
npm run build:electron
```

`codock help`와 `codock version`은 빌드 산출물과 Node.js 없이도 동작합니다.

## 설치

저장소 루트에서 실행합니다. `sudo`는 필요하지 않습니다.

```bash
bash cli/install-linux.sh                      # ~/.local/bin/codock 심볼릭 링크 생성
bash cli/install-linux.sh --dry-run            # 변경 없이 계획만 출력
bash cli/install-linux.sh --prefix "$HOME/.local"
bash cli/install-linux.sh --force              # 기존 일반 파일을 백업(.bak.<timestamp>) 후 교체
```

- 기본 설치 위치: `$HOME/.local/bin/codock` → `<repo>/cli/bin/codock` 심볼릭 링크
- `--prefix <dir>`(또는 `--prefix=<dir>`): 링크를 `<dir>/bin/codock`에 만듭니다.
- `--dry-run`: 파일을 만들거나 바꾸지 않고 수행할 작업만 출력합니다.
- `--force`: `<prefix>/bin/codock`에 심볼릭 링크가 아닌 일반 파일이 있으면 백업 후 교체합니다. (없으면 오류로 중단)
- 설치 스크립트는 `<prefix>/bin` 외에는 아무것도 쓰지 않으며 Node.js가 없어도 링크는 만들고 경고만 출력합니다.

`$HOME/.local/bin`이 `PATH`에 없으면 설치 스크립트가 아래 안내를 출력합니다.

```bash
export PATH="$HOME/.local/bin:$PATH"
```

수동 설치는 다음과 같습니다.

```bash
chmod +x cli/bin/codock
ln -sfn "$(pwd)/cli/bin/codock" "$HOME/.local/bin/codock"
```

## 런처 동작

`cli/bin/codock`은 다음 순서로 동작합니다.

1. 첫 인자가 `help`/`--help`/`-h`(또는 인자 없음)이면 도움말을 출력하고 종료합니다.
2. 첫 인자가 `version`/`--version`/`-v`이면 `package.json`의 `version`을 출력하고 종료합니다.
3. `node` 실행 파일을 찾고 버전이 22 이상인지 확인합니다. 없거나 낮으면 안내 메시지와 함께 종료 코드 1로 끝납니다.
4. `cli/codock-cli.mjs`를 찾아 `exec node <cli/codock-cli.mjs> <인자...>`로 넘깁니다.

### 환경 변수

| 변수 | 설명 |
|---|---|
| `CODOCK_NODE` | 사용할 Node.js 22+ 실행 파일 경로. 미지정 시 `PATH`의 `node`, 그다음 `/usr/local/bin/node`, `/usr/bin/node`, `$HOME/.local/bin/node` 순으로 찾습니다. |
| `CODOCK_CLI_JS` | 실행할 `cli/codock-cli.mjs` 경로를 직접 지정합니다. |

`CODOCK_CLI_JS`를 지정하지 않으면 다음 순서로 `codock-cli.mjs`를 찾습니다.

1. 런처(심볼릭 링크는 실제 경로로 해석)와 같은 디렉터리의 `../codock-cli.mjs`
2. 현재 작업 디렉터리에서 위로 최대 8단계까지 `cli/codock-cli.mjs` 탐색
3. `$HOME/.codock/cli/codock-cli.mjs`

## 명령어

아래 목록이 이 CLI에 실제로 존재하는 명령의 전부입니다. `[dir]`을 생략하면 현재 디렉터리를 사용합니다.

| 명령어 | 설명 | 주요 옵션 |
|---|---|---|
| `codock help`, `--help`, `-h` | 도움말 출력 (런처) | |
| `codock version`, `--version`, `-v` | CLI 버전 출력 (런처, `package.json`의 `version`) | |
| `codock init [dir]` | 새 프로젝트 초기화 (`codock.project.json`, `schemaVersion` 3, `surfaces` 포함) | `--json` |
| `codock validate [dir]` | 프로젝트 구조·서피스(main/widget/screens)·매니페스트 검증 | `--json` |
| `codock build [dir]` | 메인 화면과 홈 위젯을 분리해 정적 번들 빌드 | `--out <dir>`, `--json` |
| `codock pack [dir]` | 선택한 타깃으로 패키징 | `--target <t>`, `--out <dir>`, `--platforms <list>`, `--allow-unbranched-host-api`, `--no-enforce-dual-runtime`, `--json` |
| `codock sdk list` | 공식 SDK 레지스트리 조회 | `--lang`, `--ext`, `--offline`, `--json`, `--lang-registry-file <file>`, `--ext-registry-file <file>` |

### 프로젝트 명령

#### `codock init [dir] [--json]`

- 지정한 디렉터리에 `codock.project.json`을 만듭니다(없으면 디렉터리와 기본 프로젝트를 생성).
- `schemaVersion` 3, `surfaces`(main/widget/screens) 구조를 갖춥니다.
- `--json` 출력 예:

```json
{
  "ok": true,
  "path": "/path/to/project/codock.project.json",
  "schemaVersion": 3,
  "surfaces": { "main": "main", "widget": "widget", "screens": [] }
}
```

#### `codock validate [dir] [--json]`

- `codock.project.json`의 JSON 구문, `meta` 필수 값, `surfaces`, 매니페스트를 검사합니다.
- 통과: 종료 코드 0. 실패: 종료 코드 2와 오류 목록.
- `--json` 출력에는 `ok`, `path`, `schemaVersion`, `surfaces`, `errors`, `warnings`가 포함됩니다.

#### `codock build [dir] [--out <dir>] [--json]`

- 기본 출력 디렉터리는 `<dir>/dist-build`입니다.
- 생성 파일: `main/index.html`, `main/styles.css`, `main/app.js`, (위젯이 활성화된 경우) `widget/widget.html`, `widget/widget.css`, `widget/widget.js`, `build-manifest.json`.
- 검증에 실패하면 빌드하지 않고 종료 코드 2로 끝납니다.
- `--json` 출력은 `build-manifest.json`과 같은 내용(`ok`, `projectId`, `outDir`, `separatedSurfaces`, `main`, `widget`)입니다.

#### `codock pack [dir] --target <target> [--out <dir>] [--json]`

- `--target`은 필수이며 다음 중 하나입니다: `web-bdm`, `flutter-bdm`, `electron`, `web-deploy`.
- 기본 출력 디렉터리는 `<dir>/dist-export`입니다.
- `electron` 타깃의 `--platforms` 기본값은 `linux-x64`이며 쉼표로 여러 개를 지정할 수 있습니다.
- `--allow-unbranched-host-api` 또는 `--no-enforce-dual-runtime`은 이중 런타임 검사를 완화합니다.
- `--target`이 없거나 허용 범위 밖이면 종료 코드 1입니다.

#### `codock sdk list [--lang|--ext] [--offline] [--json]`

- 공식 SDK 레지스트리(`lang`/`ext`) 패키지 목록과 검증 배지·경계 라벨을 조회합니다.
- `--lang` 또는 `--ext`로 한쪽만 조회합니다.
- 레지스트리 상태는 `fresh`, `cache`, `stale-cache`, `offline-fallback`, `error` 중 하나로 보고됩니다.
- `--offline`: 네트워크 조회를 하지 않고 내장 오프라인 스냅샷(`offline-fallback`)으로 결과를 냅니다. `--lang-registry-file <file>` / `--ext-registry-file <file>`로 로컬 레지스트리 JSON을 지정할 수 있으며, 같은 이름의 환경 변수 `CODOCK_SDK_LANG_REGISTRY_FILE` / `CODOCK_SDK_EXT_REGISTRY_FILE`도 사용할 수 있습니다.
- 레지스트리 파일을 읽지 못하거나 조회가 실패하면 종료 코드 3입니다.

### 호환 명령 (기존 스크립트 위임)

아래 명령은 `cli/codock-cli.mjs`가 `sdk/codock-cli.mjs`로 그대로 위임합니다. `--json` 옵션은 지원하지 않습니다.

| 명령어 | 설명 |
|---|---|
| `codock pack-web [dir] [outDir]` | `*.web.BDM` 패키징 |
| `codock pack-web-deploy [dir] [outDir]` | 웹 배포 번들 생성 |
| `codock pack-flutter [dir] [outDir]` | `*.flutter.BDM` 패키징 |
| `codock pack-electron [dir] [--platforms <list>] [outDir]` | Windows/macOS/Linux Electron 앱 번들 익스포트 |
| `codock mcp [dir] [--tunnel] [--port <n>]` | MCP 서버 단독 실행 (기본 포트 47821) |
| `codock edit [dir] [--tunnel] [--port <n>]` | 웹 에디터 UI 서빙 (기본 포트 47821) |

## 종료 코드

| 코드 | 의미 |
|---|---|
| `0` | 성공 |
| `1` | 사용법 또는 런타임 오류 (알 수 없는 명령, 잘못된 옵션, Node.js 22 미만, 빌드 산출물 없음 등) |
| `2` | 검증 실패 (프로젝트 파일 누락, JSON/Craft IR 오류, 매니페스트 오류) |
| `3` | SDK 레지스트리 또는 네트워크 실패 |

호환 명령(`pack-web*`, `pack-flutter`, `pack-electron`, `mcp`, `edit`)은 성공 시 0, 실패 시 1을 반환합니다.

## AI 에이전트용 안내

에이전트가 `codock`을 호출할 때 지켜야 할 규칙입니다.

1. **비대화형 실행**: 모든 명령은 표준 입력을 요구하지 않습니다. `--yes` 같은 승인 옵션은 없습니다.
2. **항상 종료 코드를 먼저 확인**: `--json`이 있어도 실패 시 JSON이 `stdout`으로 나오는 경우가 있으므로 종료 코드(0/1/2/3)를 기준으로 성공·실패를 판단하세요.
3. **기계 판독 출력**: 지원 명령(`init`, `validate`, `build`, `pack`, `sdk list`)에 `--json`을 붙이면 `stdout`이 단일 JSON 문서입니다. 로그·경고는 `stderr`로 나옵니다.
4. **표준 작업 순서**:

```bash
codock init <project-dir> --json
codock validate <project-dir> --json
codock build <project-dir> --out <out-dir> --json
codock pack <project-dir> --target web-bdm --out <package-dir> --json
```

5. **사전 조건 확인**: 프로젝트 명령 전에 저장소에 `dist-electron/electron/mcp/mcpServer.js`, `dist-electron/sdk/surfaces.js`, `dist-electron/sdk/sdk-registry-client.js`가 있는지 확인하세요. 없으면 `npm run build:electron`을 먼저 실행해야 하며, 없을 때 CLI는 종료 코드 1과 안내 메시지를 냅니다.
6. **검증 실패 시 중단**: `validate` 또는 `pack`이 종료 코드 2를 반환하면 `errors` 배열을 읽고 프로젝트를 고친 뒤 다시 실행하세요.
7. **네트워크 사용 범위**: `sdk list`만 네트워크를 사용합니다. 오프라인이어야 하면 `--offline`과 `--lang-registry-file`/`--ext-registry-file`을 사용하세요.
8. **파일 쓰기 범위**: `init`은 `[dir]`에, `build`/`pack`은 `--out`(기본값 `<dir>/dist-build`, `<dir>/dist-export`)에만 씁니다.
9. **루트 권한 불필요**: `sudo` 없이 실행합니다. 설치는 `bash cli/install-linux.sh --prefix <dir>`를 사용하세요.
10. **환경 변수**: Node.js 22 이상이 `PATH`에 없으면 `CODOCK_NODE`, CLI 위치가 다르면 `CODOCK_CLI_JS`를 지정하세요.

## 문제 해결

| 증상 | 원인과 해결 |
|---|---|
| `[codock] Node.js 22+ is required ...` | Node.js 22 LTS 이상을 설치하거나 `CODOCK_NODE`를 지정하세요. |
| `[codock] SDK/Electron 빌드 산출물이 없습니다 ...` | 저장소 루트에서 `npm run build:electron`을 실행하세요. |
| `[codock] Could not find cli/codock-cli.mjs.` | 저장소 체크아웃 안에서 실행하거나 `CODOCK_CLI_JS`로 경로를 지정하세요. |
| `codock: command not found` | `~/.local/bin`을 `PATH`에 추가하거나 새 셸을 여세요. |
| 설치 시 `regular file already exists` | 기존 파일을 보관하려면 `--force`(자동 백업) 또는 다른 `--prefix`를 사용하세요. |
| `sdk list`가 종료 코드 3 | 네트워크/레지스트리 주소를 확인하거나 `--offline`과 로컬 레지스트리 파일을 사용하세요. |

## 테스트

```bash
npm run build:electron          # 프로젝트 명령 테스트에 필요
bash cli/test_linux_cli.sh      # Linux 스모크 테스트 (help, version, init, validate, build, 설치 스크립트, 금지 문자열 검사)
node --test tests/codock-linux-cli.test.mjs   # CI용 단위 테스트
```

- `cli/test_linux_cli.sh`는 Node.js 22+가 필요하며 `CODOCK_NODE`를 지정할 수 있습니다. 환경 변수 `CODOCK_TEST_SKIP_BUILD=1`을 설정하면 `init`/`validate`/`build` 실동작 검사를 건너뜁니다(빌드 산출물이 없는 환경용).
- 금지 문자열 검사는 이번에 추가된 Linux CLI 파일(`cli/bin/codock`, `cli/install-linux.sh`, `cli/LINUX_CLI.md`, `cli/test_linux_cli.sh`, `tests/codock-linux-cli.test.mjs`)만 대상으로 합니다.

## 관련 파일

| 경로 | 역할 |
|---|---|
| `cli/bin/codock` | Linux 런처 (Node.js 22+ 검사, 도움말/버전, `codock-cli.mjs` 실행) |
| `cli/install-linux.sh` | `<prefix>/bin/codock` 심볼릭 링크 설치 스크립트 |
| `cli/LINUX_CLI.md` | 이 문서 |
| `cli/codock-cli.mjs` | CLI 본체 (기존 파일) |
| `cli/test_linux_cli.sh` | Linux 스모크 테스트 |
| `tests/codock-linux-cli.test.mjs` | Node.js 테스트 러너용 단위 테스트 |
