#!/usr/bin/env node
/**
 * Codock Unified CLI — absorbs bodock_cli into Codock SDK.
 * Usage:
 *   codock init [dir]
 *   codock pack-web [dir] [outDir]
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
  const [cmd = 'help', targetArg, ...rest] = process.argv.slice(2);
  const targetDir = path.resolve(targetArg || process.cwd());

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`Codock CLI (Bo-dock Official Unified SDK)

Commands:
  codock init [dir]                        새 Codock 프로젝트(codock.project.json) 생성
  codock pack-web [dir] [outDir]           *.web.BDM (tier: third) 패키징
  codock pack-flutter [dir] [outDir]       *.flutter.BDM (tier: second, dart_eval) 패키징
  codock pack-electron [dir] [platforms]   Windows/macOS/Linux Electron 앱 번들 익스포트
  codock mcp [dir] [--tunnel] [--port N]   MCP 서버 (+ Cloudflare Tunnel) 단독 실행
`);
    return;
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
  const outDir = path.resolve(rest[0] && !rest[0].startsWith('--') ? rest[0] : path.join(targetDir, 'dist-export'));

  if (cmd === 'pack-web') {
    const { exportWebBdm } = require(path.join(distElectron, 'exporters', 'webBdmExporter.js'));
    const res = await exportWebBdm(project, outDir);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'pack-flutter') {
    const { exportFlutterBdm } = require(path.join(distElectron, 'exporters', 'flutterBdmExporter.js'));
    const res = await exportFlutterBdm(project, outDir);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'pack-electron') {
    const { exportElectronApp } = require(path.join(distElectron, 'exporters', 'electronExporter.js'));
    const platArg = rest.find((a) => !a.startsWith('--')) || 'win32-x64,darwin-arm64,linux-x64';
    const platforms = platArg.split(',').map((s) => s.trim()).filter(Boolean);
    const results = await exportElectronApp(project, platforms, path.join(targetDir, 'dist-export'));
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  if (cmd === 'mcp') {
    const withTunnel = rest.includes('--tunnel');
    const portIdx = rest.indexOf('--port');
    const port = portIdx >= 0 && rest[portIdx + 1] ? Number(rest[portIdx + 1]) : 47821;
    const mcp = new CodockMcpServer();
    mcp.setCallbacks({ onLog: (m) => console.log(m) });
    const status = await mcp.start(targetDir, withTunnel, port);
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  console.error(`[codock] 알 수 없는 명령어: ${cmd}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
