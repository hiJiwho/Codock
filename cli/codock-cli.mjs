#!/usr/bin/env node
/**
 * Codock v2 Unified CLI (`cli/codock-cli.mjs`) — W5
 *
 * Commands:
 *   codock init [dir] [--json]
 *   codock validate [dir] [--json]
 *   codock build [dir] [--out dir] [--json]
 *   codock pack [dir] --target web-bdm|flutter-bdm|electron|web-deploy [--out dir] [--json]
 *   codock sdk list [--lang|--ext] [--json] [--offline]
 *
 * Legacy commands delegated cleanly to `sdk/codock-cli.mjs`:
 *   pack-web, pack-web-deploy, pack-flutter, pack-electron, mcp, edit
 *
 * Exit codes:
 *   0 — 성공 (Success)
 *   1 — 사용법 또는 런타임 오류 (Usage / Runtime error)
 *   2 — 프로젝트/서피스/매니페스트 검증 실패 (Validation failure)
 *   3 — SDK 레지스트리 또는 네트워크 실패 (Registry / Network failure)
 *
 * Zero external dependencies — Node 22+ built-in modules only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  USAGE_OR_RUNTIME: 1,
  VALIDATION_FAILED: 2,
  REGISTRY_OR_NETWORK: 3,
});

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_ELECTRON = path.join(REPO_ROOT, 'dist-electron');
const DIST_ELECTRON_APP = path.join(DIST_ELECTRON, 'electron');
const DIST_SDK = path.join(DIST_ELECTRON, 'sdk');
const LEGACY_CLI_PATH = path.join(REPO_ROOT, 'sdk', 'codock-cli.mjs');

const LEGACY_DELEGATED_COMMANDS = new Set([
  'pack-web',
  'pack-web-deploy',
  'pack-flutter',
  'pack-electron',
  'mcp',
  'edit',
]);

const VALID_PACK_TARGETS = new Set(['web-bdm', 'flutter-bdm', 'electron', 'web-deploy']);

function ensureBuilt() {
  if (
    !fs.existsSync(path.join(DIST_ELECTRON_APP, 'mcp', 'mcpServer.js')) ||
    !fs.existsSync(path.join(DIST_SDK, 'surfaces.js')) ||
    !fs.existsSync(path.join(DIST_SDK, 'sdk-registry-client.js'))
  ) {
    console.error(
      '[codock] SDK/Electron 빌드 산출물이 없습니다. 먼저 `npm run build:electron`을 실행해 주세요.'
    );
    process.exit(EXIT_CODES.USAGE_OR_RUNTIME);
  }
}

function printHelp() {
  console.log(`Codock CLI v2 (Bo-dock Official Unified SDK)

사용법:
  codock init [dir] [--json]
      새 Codock v2 프로젝트(codock.project.json, schemaVersion 3, surfaces 포함) 초기화
  codock validate [dir] [--json]
      프로젝트 구조·서피스(위젯/메인/멀티 화면)·매니페스트 검증 (실패 시 exit 2)
  codock build [dir] [--out dir] [--json]
      메인 화면(main/)과 홈 위젯(widget/)을 완전 분리해 정적 번들 빌드
  codock pack [dir] --target web-bdm|flutter-bdm|electron|web-deploy [--out dir] [--json]
      지정 타깃으로 패키지/배포 번들 생성
  codock sdk list [--lang|--ext] [--json] [--offline]
      2리포 공식 SDK 레지스트리(lang/ext) 목록·검증 배지·플랫폼 경계 라벨 조회

기존 호환 명령 (sdk/codock-cli.mjs 위임):
  codock pack-web | pack-web-deploy | pack-flutter | pack-electron | mcp | edit

종료 코드(Exit Code):
  0  성공
  1  사용법 또는 런타임 오류
  2  검증 실패 (프로젝트/서피스/매니페스트)
  3  SDK 레지스트리 또는 네트워크 실패
`);
}

function getFlagValue(args, flagName) {
  const eqPrefix = `${flagName}=`;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith(eqPrefix)) {
      return a.slice(eqPrefix.length);
    }
    if (a === flagName) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('-')) return next;
      return '';
    }
  }
  return undefined;
}

function getPositionalDir(args, consumedValueFlags) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('-')) {
      const baseFlag = a.includes('=') ? a.slice(0, a.indexOf('=')) : a;
      if (!a.includes('=') && consumedValueFlags.has(baseFlag)) {
        i += 1; // skip flag value
      }
      continue;
    }
    return a;
  }
  return undefined;
}

function readProjectFileStrict(targetDir) {
  const projectFile = path.join(targetDir, 'codock.project.json');
  if (!fs.existsSync(projectFile)) {
    return {
      ok: false,
      projectFile,
      error: `프로젝트 파일을 찾을 수 없습니다: ${projectFile}`,
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, projectFile, error: 'codock.project.json 루트는 JSON 객체여야 합니다.' };
    }
    return { ok: true, projectFile, raw };
  } catch (err) {
    return {
      ok: false,
      projectFile,
      error: `codock.project.json JSON 파싱 실패: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function validateProjectObject(rawProject) {
  const { ensureProjectSurfaces, validateProjectSurfaces } = require(path.join(DIST_SDK, 'surfaces.js'));
  const { buildBdmManifest, getMissingRequiredBdmMeta, validateBdmManifest } = require(
    path.join(DIST_SDK, 'bdm-manifest.js')
  );
  const { isValidCraftUiJson } = require(path.join(DIST_SDK, 'ir-core.js'));

  const errors = [];
  const warnings = [];

  if (!rawProject || typeof rawProject !== 'object' || !rawProject.meta || typeof rawProject.meta !== 'object') {
    return {
      ok: false,
      errors: ['프로젝트에 필수 meta 객체가 없습니다.'],
      warnings,
      project: null,
    };
  }

  const project = ensureProjectSurfaces(rawProject);
  const surfCheck = validateProjectSurfaces(project);
  errors.push(...surfCheck.errors);
  warnings.push(...surfCheck.warnings);

  const missingMeta = getMissingRequiredBdmMeta(project.meta);
  if (missingMeta.length > 0) {
    errors.push(`필수 메타데이터 누락: ${missingMeta.join(', ')}`);
  }

  const kind = project.meta.projectKind ?? 'bodock-web';
  if (kind === 'bodock-web' || kind === 'bodock-flutter') {
    const hasCustomWidget = Boolean(
      project.meta.widgetEnabled &&
      project.surfaces.widget &&
      isValidCraftUiJson(project.surfaces.widget.uiJson)
    );
    const manifest = buildBdmManifest(project, {
      kind: kind === 'bodock-flutter' ? 'flutter' : 'web',
      hasCustomWidget,
    });
    const manifestErrors = validateBdmManifest(manifest);
    for (const me of manifestErrors) {
      errors.push(`매니페스트 오류: ${me}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    project,
  };
}

function handleInit(rest) {
  ensureBuilt();
  const asJson = rest.includes('--json');
  const dirArg = getPositionalDir(rest, new Set());
  const targetDir = path.resolve(dirArg || process.cwd());

  const { loadProjectFromDir, saveProjectToDir } = require(
    path.join(DIST_ELECTRON_APP, 'mcp', 'mcpServer.js')
  );
  const { ensureProjectSurfaces, CODOCK_SURFACES_SCHEMA_VERSION } = require(
    path.join(DIST_SDK, 'surfaces.js')
  );

  const loaded = loadProjectFromDir(targetDir);
  const normalized = ensureProjectSurfaces({
    ...loaded,
    schemaVersion: CODOCK_SURFACES_SCHEMA_VERSION,
  });
  const savedPath = saveProjectToDir(targetDir, normalized);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          path: savedPath,
          schemaVersion: normalized.schemaVersion,
          surfaces: {
            main: normalized.surfaces.main.id,
            widget: normalized.surfaces.widget ? normalized.surfaces.widget.id : null,
            screens: normalized.surfaces.screens.map((s) => s.id),
          },
        },
        null,
        2
      )
    );
  } else {
    console.log(`[codock] 프로젝트 초기화 완료: ${savedPath} (schemaVersion ${normalized.schemaVersion})`);
  }
  return EXIT_CODES.SUCCESS;
}

function handleValidate(rest) {
  ensureBuilt();
  const asJson = rest.includes('--json');
  const dirArg = getPositionalDir(rest, new Set());
  const targetDir = path.resolve(dirArg || process.cwd());

  const readRes = readProjectFileStrict(targetDir);
  if (!readRes.ok) {
    if (asJson) {
      console.log(JSON.stringify({ ok: false, path: readRes.projectFile, errors: [readRes.error], warnings: [] }, null, 2));
    } else {
      console.error(`[codock] 검증 실패: ${readRes.error}`);
    }
    return EXIT_CODES.VALIDATION_FAILED;
  }

  const result = validateProjectObject(readRes.raw);
  const payload = {
    ok: result.ok,
    path: readRes.projectFile,
    schemaVersion: result.project?.schemaVersion ?? readRes.raw.schemaVersion ?? 1,
    surfaces: result.project
      ? {
          main: result.project.surfaces.main.id,
          widget: result.project.surfaces.widget ? result.project.surfaces.widget.id : null,
          screens: result.project.surfaces.screens.map((s) => ({ id: s.id, name: s.name })),
        }
      : null,
    errors: result.errors,
    warnings: result.warnings,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
  } else if (result.ok) {
    console.log(`[codock] 검증 통과: ${readRes.projectFile}`);
    console.log(
      `  - 서피스: main(${payload.surfaces.main}), widget(${payload.surfaces.widget ?? '없음'}), 서브 화면 ${payload.surfaces.screens.length}개`
    );
    for (const w of result.warnings) {
      console.log(`  - 경고: ${w}`);
    }
  } else {
    console.error(`[codock] 검증 실패 (${result.errors.length}건): ${readRes.projectFile}`);
    for (const e of result.errors) {
      console.error(`  - 오류: ${e}`);
    }
  }
  return result.ok ? EXIT_CODES.SUCCESS : EXIT_CODES.VALIDATION_FAILED;
}

function handleBuild(rest) {
  ensureBuilt();
  const asJson = rest.includes('--json');
  const outArg = getFlagValue(rest, '--out');
  if (outArg === '') {
    console.error('[codock] --out 옵션 뒤에 출력 디렉터리 경로를 지정하세요.');
    return EXIT_CODES.USAGE_OR_RUNTIME;
  }
  const dirArg = getPositionalDir(rest, new Set(['--out']));
  const targetDir = path.resolve(dirArg || process.cwd());
  const outDir = path.resolve(outArg || path.join(targetDir, 'dist-build'));

  const readRes = readProjectFileStrict(targetDir);
  if (!readRes.ok) {
    if (asJson) {
      console.log(JSON.stringify({ ok: false, errors: [readRes.error] }, null, 2));
    } else {
      console.error(`[codock] 빌드 실패: ${readRes.error}`);
    }
    return EXIT_CODES.VALIDATION_FAILED;
  }

  const validation = validateProjectObject(readRes.raw);
  if (!validation.ok || !validation.project) {
    if (asJson) {
      console.log(JSON.stringify({ ok: false, errors: validation.errors, warnings: validation.warnings }, null, 2));
    } else {
      console.error(`[codock] 프로젝트 검증 실패로 빌드를 중단했습니다:`);
      for (const e of validation.errors) console.error(`  - ${e}`);
    }
    return EXIT_CODES.VALIDATION_FAILED;
  }

  const project = validation.project;
  const { extractMainOnlyProject, extractWidgetOnlyProject } = require(path.join(DIST_SDK, 'surfaces.js'));
  const { buildWebBundleFiles, buildWebBdmWidgetHtml } = require(
    path.join(DIST_ELECTRON_APP, 'exporters', 'irTranspiler.js')
  );
  const { isValidCraftUiJson } = require(path.join(DIST_SDK, 'ir-core.js'));

  const mainProj = extractMainOnlyProject(project);
  const mainBundle = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: project.meta.projectKind ?? 'bodock-web',
    uiJson: mainProj.uiJson,
    tsCode: mainProj.tsCode,
    assets: project.assets,
    screens: mainProj.surfaces.screens,
  });

  const mainOutDir = path.join(outDir, 'main');
  fs.mkdirSync(mainOutDir, { recursive: true });
  fs.writeFileSync(path.join(mainOutDir, 'index.html'), mainBundle.html, 'utf8');
  fs.writeFileSync(path.join(mainOutDir, 'styles.css'), mainBundle.css, 'utf8');
  fs.writeFileSync(path.join(mainOutDir, 'app.js'), mainBundle.js, 'utf8');

  let widgetBuilt = false;
  const widgetProj = project.meta.widgetEnabled ? extractWidgetOnlyProject(project) : null;
  if (widgetProj && isValidCraftUiJson(widgetProj.uiJson)) {
    const widgetBundle = buildWebBundleFiles({
      id: `${project.meta.id}-widget`,
      name: `${project.meta.name} Widget`,
      projectKind: 'bodock-web',
      uiJson: widgetProj.uiJson,
      tsCode: widgetProj.tsCode,
      assets: project.assets,
    });
    const widgetHtml = buildWebBdmWidgetHtml({
      moduleId: project.meta.id,
      widgetBundleHtml: widgetBundle.html,
      widgetCss: widgetBundle.css,
      mainJs: widgetBundle.js,
      assets: project.assets,
    });
    const widgetOutDir = path.join(outDir, 'widget');
    fs.mkdirSync(widgetOutDir, { recursive: true });
    fs.writeFileSync(path.join(widgetOutDir, 'widget.html'), widgetHtml, 'utf8');
    fs.writeFileSync(path.join(widgetOutDir, 'widget.css'), widgetBundle.css, 'utf8');
    fs.writeFileSync(path.join(widgetOutDir, 'widget.js'), widgetBundle.js, 'utf8');
    widgetBuilt = true;
  }

  const buildManifest = {
    ok: true,
    projectId: project.meta.id,
    outDir,
    separatedSurfaces: true,
    main: {
      dir: mainOutDir,
      screens: ['main', ...mainProj.surfaces.screens.map((s) => s.id)],
      files: ['index.html', 'styles.css', 'app.js'],
    },
    widget: widgetBuilt
      ? {
          dir: path.join(outDir, 'widget'),
          files: ['widget.html', 'widget.css', 'widget.js'],
        }
      : null,
  };
  fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(buildManifest, null, 2), 'utf8');

  if (asJson) {
    console.log(JSON.stringify(buildManifest, null, 2));
  } else {
    console.log(`[codock] 빌드 완료: ${outDir}`);
    console.log(`  - 메인 화면(${buildManifest.main.screens.length}개 화면): ${mainOutDir}`);
    if (widgetBuilt) {
      console.log(`  - 홈 위젯(분리 빌드): ${path.join(outDir, 'widget')}`);
    }
  }
  return EXIT_CODES.SUCCESS;
}

async function handlePack(rest) {
  ensureBuilt();
  const asJson = rest.includes('--json');
  const target = getFlagValue(rest, '--target');
  const outArg = getFlagValue(rest, '--out');
  if (!target || !VALID_PACK_TARGETS.has(target)) {
    const msg = `유효한 --target 옵션을 지정하세요. (허용: web-bdm | flutter-bdm | electron | web-deploy, 입력: ${target || '없음'})`;
    if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`[codock] ${msg}`);
    return EXIT_CODES.USAGE_OR_RUNTIME;
  }
  if (outArg === '') {
    console.error('[codock] --out 옵션 뒤에 출력 디렉터리 경로를 지정하세요.');
    return EXIT_CODES.USAGE_OR_RUNTIME;
  }

  const dirArg = getPositionalDir(rest, new Set(['--target', '--out', '--platforms']));
  const targetDir = path.resolve(dirArg || process.cwd());
  const outDir = path.resolve(outArg || path.join(targetDir, 'dist-export'));
  const enforceDualRuntime = !(
    rest.includes('--allow-unbranched-host-api') || rest.includes('--no-enforce-dual-runtime')
  );

  const readRes = readProjectFileStrict(targetDir);
  if (!readRes.ok) {
    if (asJson) console.log(JSON.stringify({ ok: false, errors: [readRes.error] }, null, 2));
    else console.error(`[codock] 패키징 실패: ${readRes.error}`);
    return EXIT_CODES.VALIDATION_FAILED;
  }
  const { ensureProjectSurfaces } = require(path.join(DIST_SDK, 'surfaces.js'));
  const project = ensureProjectSurfaces(readRes.raw);

  if (target === 'web-bdm') {
    const { exportWebBdm } = require(path.join(DIST_ELECTRON_APP, 'exporters', 'webBdmExporter.js'));
    const res = await exportWebBdm(project, outDir, { enforceDualRuntime });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else if (res.ok) console.log(`[codock] web-bdm 패키징 완료: ${res.outputPath}`);
    else console.error(`[codock] web-bdm 패키징 실패: ${res.message}`);
    return res.ok ? EXIT_CODES.SUCCESS : EXIT_CODES.USAGE_OR_RUNTIME;
  }

  if (target === 'flutter-bdm') {
    const { exportFlutterBdm } = require(path.join(DIST_ELECTRON_APP, 'exporters', 'flutterBdmExporter.js'));
    const res = await exportFlutterBdm(project, outDir, { enforceDualRuntime });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else if (res.ok) console.log(`[codock] flutter-bdm 패키징 완료: ${res.outputPath}`);
    else console.error(`[codock] flutter-bdm 패키징 실패: ${res.message}`);
    return res.ok ? EXIT_CODES.SUCCESS : EXIT_CODES.USAGE_OR_RUNTIME;
  }

  if (target === 'electron') {
    const rawPlatforms = getFlagValue(rest, '--platforms') || 'linux-x64';
    const platforms = rawPlatforms.split(',').map((s) => s.trim()).filter(Boolean);
    const { exportElectronApp } = require(path.join(DIST_ELECTRON_APP, 'exporters', 'electronExporter.js'));
    const results = await exportElectronApp(project, platforms, false, outDir, { enforceDualRuntime });
    const ok = Array.isArray(results) && results.length > 0 && results.every((r) => r?.ok);
    if (asJson) console.log(JSON.stringify({ ok, target: 'electron', results }, null, 2));
    else if (ok) console.log(`[codock] electron 패키징 완료: ${results.map((r) => r.outputPath).join(', ')}`);
    else console.error(`[codock] electron 패키징 실패: ${results.map((r) => r.message).join(' / ')}`);
    return ok ? EXIT_CODES.SUCCESS : EXIT_CODES.USAGE_OR_RUNTIME;
  }

  if (target === 'web-deploy') {
    const { buildWebDeployBundleFiles } = require(path.join(DIST_SDK, 'web-bdm-browser.js'));
    try {
      const { files, warnings } = await buildWebDeployBundleFiles(project, { enforceDualRuntime });
      fs.mkdirSync(outDir, { recursive: true });
      for (const [name, content] of Object.entries(files)) {
        const dest = path.resolve(outDir, name);
        const rel = path.relative(outDir, dest);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`안전하지 않은 출력 경로: ${name}`);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content, 'utf8');
      }
      const payload = { ok: true, target: 'web-deploy', outputPath: outDir, files: Object.keys(files), warnings };
      if (asJson) console.log(JSON.stringify(payload, null, 2));
      else console.log(`[codock] web-deploy 번들 생성 완료: ${outDir} (${Object.keys(files).length}개 파일)`);
      return EXIT_CODES.SUCCESS;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (asJson) console.log(JSON.stringify({ ok: false, target: 'web-deploy', error: msg }, null, 2));
      else console.error(`[codock] web-deploy 패키징 실패: ${msg}`);
      return EXIT_CODES.USAGE_OR_RUNTIME;
    }
  }

  return EXIT_CODES.USAGE_OR_RUNTIME;
}

async function handleSdk(rest) {
  ensureBuilt();
  const [subCmd, ...subArgs] = rest;
  if (subCmd !== 'list') {
    console.error(`[codock] 알 수 없는 sdk 하위 명령어입니다: ${subCmd || '(없음)'} (허용: sdk list)`);
    return EXIT_CODES.USAGE_OR_RUNTIME;
  }

  const asJson = subArgs.includes('--json');
  const offline = subArgs.includes('--offline');
  const onlyLang = subArgs.includes('--lang');
  const onlyExt = subArgs.includes('--ext');
  const langFile =
    getFlagValue(subArgs, '--lang-registry-file') ?? process.env.CODOCK_SDK_LANG_REGISTRY_FILE;
  const extFile =
    getFlagValue(subArgs, '--ext-registry-file') ?? process.env.CODOCK_SDK_EXT_REGISTRY_FILE;

  const {
    createSdkRegistryClient,
    LANG_SDK_REGISTRY_PRIMARY_URL,
    EXT_SDK_REGISTRY_PRIMARY_URL,
  } = require(path.join(DIST_SDK, 'sdk-registry-client.js'));
  const { buildSdkStoreListItems } = require(path.join(DIST_SDK, 'sdk-trust-policy.js'));

  const readJsonFile = (filePath) => {
    if (!filePath) return undefined;
    return JSON.parse(fs.readFileSync(path.resolve(filePath), 'utf8'));
  };

  let offlineLangSnapshot;
  let offlineExtSnapshot;
  try {
    if (langFile) offlineLangSnapshot = readJsonFile(langFile);
    if (extFile) offlineExtSnapshot = readJsonFile(extFile);
  } catch (err) {
    const msg = `로컬 레지스트리 파일 읽기 실패: ${err instanceof Error ? err.message : String(err)}`;
    if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`[codock] ${msg}`);
    return EXIT_CODES.REGISTRY_OR_NETWORK;
  }

  const useOfflineFetch = offline || Boolean(langFile || extFile);
  const client = createSdkRegistryClient({
    ...(useOfflineFetch
      ? {
          fetchImpl: async () => {
            throw new Error('offline mode');
          },
        }
      : {}),
    ...(offlineLangSnapshot !== undefined ? { offlineLangSnapshot } : {}),
    ...(offlineExtSnapshot !== undefined ? { offlineExtSnapshot } : {}),
  });

  const combined = await client.loadAllRegistries({ forceRefresh: true });
  const wantLang = !onlyExt || onlyLang;
  const wantExt = !onlyLang || onlyExt;

  const rawPackages = [];
  if (wantLang && combined.lang.registry?.packages) {
    rawPackages.push(...combined.lang.registry.packages);
  }
  if (wantExt && combined.ext.registry?.packages) {
    rawPackages.push(...combined.ext.registry.packages);
  }

  const langFailed = wantLang && combined.lang.status === 'error';
  const extFailed = wantExt && combined.ext.status === 'error';
  if ((langFailed && extFailed) || (wantLang && !wantExt && langFailed) || (wantExt && !wantLang && extFailed)) {
    const payload = {
      ok: false,
      status: { lang: combined.lang.status, ext: combined.ext.status },
      errors: combined.errors,
      packages: [],
    };
    if (asJson) console.log(JSON.stringify(payload, null, 2));
    else console.error(`[codock] SDK 레지스트리 조회 실패: ${combined.errors.join(' / ')}`);
    return EXIT_CODES.REGISTRY_OR_NETWORK;
  }

  const items = buildSdkStoreListItems(rawPackages, { fromOfficialRegistry: true });
  const payload = {
    ok: true,
    sources: {
      lang: {
        url: combined.lang.sourceUrl ?? LANG_SDK_REGISTRY_PRIMARY_URL,
        status: combined.lang.status,
      },
      ext: {
        url: combined.ext.sourceUrl ?? EXT_SDK_REGISTRY_PRIMARY_URL,
        status: combined.ext.status,
      },
    },
    packages: items.map((item) => ({
      id: item.id,
      name: item.name,
      version: item.version,
      kind: item.kind,
      verified: item.trust.verified,
      badge: item.badgeView.label,
      requiresBodockSdk: item.requiresBodockSdk,
      boundaryLabel: item.boundaryLabel,
      author: item.author,
      blockCount: item.blockCount,
      targets: item.targets,
      requiresLang: item.requiresLang,
    })),
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`[codock] SDK 목록 (총 ${payload.packages.length}개 · lang=${combined.lang.status}, ext=${combined.ext.status})`);
    for (const pkg of payload.packages) {
      console.log(
        `  - ${pkg.id}@${pkg.version} [${pkg.kind}] | ${pkg.badge} | ${pkg.boundaryLabel}`
      );
    }
  }
  return EXIT_CODES.SUCCESS;
}

async function main() {
  const [cmd = 'help', ...rest] = process.argv.slice(2);

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    process.exit(EXIT_CODES.SUCCESS);
  }

  if (LEGACY_DELEGATED_COMMANDS.has(cmd)) {
    const child = spawnSync(process.execPath, [LEGACY_CLI_PATH, cmd, ...rest], {
      stdio: 'inherit',
    });
    process.exit(child.status ?? EXIT_CODES.USAGE_OR_RUNTIME);
  }

  if (cmd === 'init') {
    process.exit(handleInit(rest));
  }
  if (cmd === 'validate') {
    process.exit(handleValidate(rest));
  }
  if (cmd === 'build') {
    process.exit(handleBuild(rest));
  }
  if (cmd === 'pack') {
    const code = await handlePack(rest);
    process.exit(code);
  }
  if (cmd === 'sdk') {
    const code = await handleSdk(rest);
    process.exit(code);
  }

  console.error(`[codock] 알 수 없는 명령어입니다: ${cmd} (\`codock --help\`로 사용법을 확인하세요.)`);
  process.exit(EXIT_CODES.USAGE_OR_RUNTIME);
}

main().catch((err) => {
  console.error('[codock] 실행 중 예기치 않은 오류가 발생했습니다:', err instanceof Error ? err.message : String(err));
  process.exit(EXIT_CODES.USAGE_OR_RUNTIME);
});
