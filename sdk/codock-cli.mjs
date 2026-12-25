#!/usr/bin/env node
/**
 * Codock Unified CLI — absorbs bodock_cli into Codock SDK.
 * Usage:
 *   codock init [dir]
 *   codock pack-web [dir] [outDir]
 *   codock pack-web-deploy [dir] [outDir]
 *   codock pack-flutter [dir] [outDir]
 *   codock pack-electron [dir] [--platforms win32-x64,darwin-arm64,linux-x64]
 *   codock mcp [dir] [--tunnel] [--port 47821]
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distElectron = path.resolve(__dirname, '..', 'dist-electron', 'electron');

function ensureBuilt() {
  if (!fs.existsSync(path.join(distElectron, 'mcp', 'mcpServer.js'))) {
    console.error('[codock] Electron/SDK가 아직 빌드되지 않았습니다. 먼저 `npm run build:electron`을 실행하세요.');
    process.exit(1);
  }
}

async function main() {
  const [cmd = 'help', rawTargetArg, ...rawRest] = process.argv.slice(2);
  const hasExplicitDir = Boolean(rawTargetArg && !rawTargetArg.startsWith('-'));
  const targetDir = path.resolve(hasExplicitDir ? rawTargetArg : process.cwd());
  const rest = hasExplicitDir ? rawRest : rawTargetArg ? [rawTargetArg, ...rawRest] : [];

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`Codock CLI (Bo-dock Official Unified SDK)

Commands:
  codock init [dir]                                      새 Codock 프로젝트(codock.project.json) 생성
  codock pack-web [dir] [outDir]                         *.web.BDM (tier: third) 패키징
  codock pack-web-deploy [dir] [outDir]                  웹 배포 번들(HTML/JS/CSS + wrangler.toml) 생성
  codock pack-flutter [dir] [outDir]                     *.flutter.BDM (tier: second, dart_eval) 패키징
  codock pack-electron [dir] [--platforms list] [outDir] Windows/macOS/Linux Electron 앱 번들 익스포트
  codock mcp [dir] [--tunnel] [--port N]                 MCP 서버 (+ Cloudflare Tunnel) 단독 실행
`);
    return;
  }

  const KNOWN_COMMANDS = new Set([
    'init',
    'pack-web',
    'pack-web-deploy',
    'pack-flutter',
    'pack-electron',
    'mcp',
  ]);
  if (!KNOWN_COMMANDS.has(cmd)) {
    console.error(`[codock] 알 수 없는 명령어: ${cmd}`);
    process.exit(1);
  }

  ensureBuilt();
  const { loadProjectFromDir, saveProjectToDir, CodockMcpServer } = require(
    path.join(distElectron, 'mcp', 'mcpServer.js')
  );

  if (cmd === 'init') {
    const project = loadProjectFromDir(targetDir);
    const saved = saveProjectToDir(targetDir, project);
    console.log(`[codock] 프로젝트 초기화 완료: ${saved}`);
    return;
  }

  const project = loadProjectFromDir(targetDir);
  const positionalOut = rest.find((a) => !a.startsWith('-'));
  const outDir = path.resolve(positionalOut || path.join(targetDir, 'dist-export'));
  const enforceDualRuntime = !(
    rest.includes('--allow-unbranched-host-api') ||
    rest.includes('--no-enforce-dual-runtime')
  );

  if (cmd === 'pack-web') {
    const { exportWebBdm } = require(path.join(distElectron, 'exporters', 'webBdmExporter.js'));
    const res = await exportWebBdm(project, outDir, { enforceDualRuntime });
    console.log(JSON.stringify(res, null, 2));
    if (!res?.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'pack-web-deploy') {
    const { buildWebDeployBundleFiles } = require(
      path.resolve(__dirname, '..', 'dist-electron', 'sdk', 'web-bdm-browser.js')
    );
    try {
      const { files, warnings } = await buildWebDeployBundleFiles(project, { enforceDualRuntime });
      fs.mkdirSync(outDir, { recursive: true });
      const resolvedOut = path.resolve(outDir);
      const realOut = fs.realpathSync(resolvedOut);
      const isWithinRealOut = (candidate) => {
        const normCandidate = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
        const normRoot = process.platform === 'win32' ? realOut.toLowerCase() : realOut;
        return normCandidate === normRoot || normCandidate.startsWith(normRoot + path.sep);
      };
      for (const [name, content] of Object.entries(files)) {
        const dest = path.resolve(resolvedOut, name);
        const rel = path.relative(resolvedOut, dest);
        if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
          throw new Error(`Unsafe output path in web deploy bundle: ${name}`);
        }
        // Verify existing parent segments BEFORE mkdirSync so symlinks cannot cause out-of-root mkdir
        const parentRel = path.dirname(rel);
        if (parentRel && parentRel !== '.') {
          let cursor = resolvedOut;
          for (const seg of parentRel.split(path.sep).filter(Boolean)) {
            cursor = path.join(cursor, seg);
            try {
              const st = fs.lstatSync(cursor);
              if (st.isSymbolicLink()) {
                throw new Error(`Unsafe symlink parent in web deploy bundle: ${name}`);
              }
              const realCursor = fs.realpathSync(cursor);
              if (!isWithinRealOut(realCursor)) {
                throw new Error(`Unsafe symlink parent in web deploy bundle: ${name}`);
              }
            } catch (segErr) {
              if (segErr?.code === 'ENOENT') break;
              throw segErr;
            }
          }
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const realParent = fs.realpathSync(path.dirname(dest));
        if (!isWithinRealOut(realParent)) {
          throw new Error(`Unsafe symlink parent in web deploy bundle: ${name}`);
        }
        try {
          if (fs.lstatSync(dest).isSymbolicLink()) {
            throw new Error(`Refusing to overwrite symlink in web deploy bundle: ${name}`);
          }
        } catch (lstatErr) {
          if (lstatErr?.code !== 'ENOENT') throw lstatErr;
        }
        fs.writeFileSync(dest, content, 'utf8');
      }
      console.log(JSON.stringify({ ok: true, outDir, files: Object.keys(files), warnings }, null, 2));
    } catch (err) {
      console.log(JSON.stringify({
        ok: false,
        errorCode: err?.errorCode || 'WEB_DEPLOY_FAILED',
        message: err instanceof Error ? err.message : String(err),
      }, null, 2));
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'pack-flutter') {
    const { exportFlutterBdm } = require(path.join(distElectron, 'exporters', 'flutterBdmExporter.js'));
    const res = await exportFlutterBdm(project, outDir, { enforceDualRuntime });
    console.log(JSON.stringify(res, null, 2));
    if (!res?.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'pack-electron') {
    const { exportElectronApp } = require(path.join(distElectron, 'exporters', 'electronExporter.js'));
    const platFlagEq = rest.find((a) => a.startsWith('--platforms='));
    const platFlagIdx = rest.indexOf('--platforms');
    const autoDownloadRuntime = rest.includes('--download-runtime');
    const outFlagEq = rest.find((a) => a.startsWith('--out='));
    const outFlagIdx = rest.indexOf('--out');
    const positionalArgs = [];
    for (let i = 0; i < rest.length; i += 1) {
      const token = rest[i];
      if (token === '--platforms' || token === '--out') {
        const nextVal = rest[i + 1];
        if (!nextVal || nextVal.startsWith('-')) {
          console.error(`❌ ${token} 옵션에 값을 지정해 주세요.`);
          process.exit(1);
        }
        i += 1;
        continue;
      }
      if (!token.startsWith('-')) {
        positionalArgs.push(token);
      }
    }
    let platArg = 'win32-x64,darwin-arm64,linux-x64';
    const hasExplicitPlatforms = Boolean(
      platFlagEq || (platFlagIdx >= 0 && rest[platFlagIdx + 1] && !rest[platFlagIdx + 1].startsWith('-')),
    );
    if (platFlagEq) {
      if (!platFlagEq.slice('--platforms='.length).trim()) {
        console.error('❌ --platforms= 옵션에 하나 이상의 대상 플랫폼을 지정해 주세요.');
        process.exit(1);
      }
      platArg = platFlagEq.slice('--platforms='.length);
    } else if (platFlagIdx >= 0 && rest[platFlagIdx + 1] && !rest[platFlagIdx + 1].startsWith('-')) {
      platArg = rest[platFlagIdx + 1];
    } else if (positionalArgs.length > 0) {
      platArg = positionalArgs[0];
    }
    if (outFlagEq && !outFlagEq.slice('--out='.length).trim()) {
      console.error('❌ --out= 옵션에 출력 디렉터리 경로를 지정해 주세요.');
      process.exit(1);
    }
    const electronOutDir = outFlagEq
      ? path.resolve(outFlagEq.slice('--out='.length).trim())
      : outFlagIdx >= 0 && rest[outFlagIdx + 1] && !rest[outFlagIdx + 1].startsWith('-')
        ? path.resolve(rest[outFlagIdx + 1])
        : hasExplicitPlatforms && positionalArgs.length > 0
          ? path.resolve(positionalArgs[0])
          : !hasExplicitPlatforms && positionalArgs.length > 1
            ? path.resolve(positionalArgs[1])
            : path.join(targetDir, 'dist-export');
    const platforms = platArg.split(',').map((s) => s.trim()).filter(Boolean);
    if (platforms.length === 0) {
      console.error('❌ --platforms 옵션에 하나 이상의 유효한 대상 플랫폼을 지정해 주세요.');
      process.exit(1);
    }
    const results = await exportElectronApp(project, platforms, electronOutDir, autoDownloadRuntime, { enforceDualRuntime });
    console.log(JSON.stringify(results, null, 2));
    if (Array.isArray(results) && results.some((r) => !r?.ok)) process.exitCode = 1;
    return;
  }

  if (cmd === 'mcp') {
    const withTunnel = rest.includes('--tunnel');
    const portFlagEq = rest.find((a) => a.startsWith('--port='));
    const portIdx = rest.indexOf('--port');
    if (!portFlagEq && portIdx >= 0 && (!rest[portIdx + 1] || rest[portIdx + 1].startsWith('-'))) {
      console.error('[codock] --port 뒤에 1~65535 범위의 포트 번호를 지정하세요.');
      process.exit(1);
    }
    const rawPort = (portFlagEq
      ? portFlagEq.slice('--port='.length)
      : portIdx >= 0
        ? rest[portIdx + 1]
        : '47821').trim();
    const port = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(`[codock] 잘못된 포트 번호입니다: ${rawPort}`);
      process.exit(1);
    }
    const mcp = new CodockMcpServer();
    mcp.setCallbacks({ onLog: (m) => console.log(m) });
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      mcp.stop()
        .catch((err) => {
          console.error('[codock] MCP shutdown error:', err);
          process.exitCode = 1;
        })
        .finally(() => process.exit(process.exitCode ?? 0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    const status = await mcp.start(targetDir, withTunnel, port);
    console.log(JSON.stringify(status, null, 2));
    if (!status?.running) {
      process.exitCode = 1;
    }
    return;
  }

  console.error(`[codock] 알 수 없는 명령어: ${cmd}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
