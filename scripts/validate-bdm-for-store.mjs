#!/usr/bin/env node
/**
 * Track 72 / Round 97 — Bo-dock Store compatibility validator CLI for `.BDM` archives.
 *
 * Usage:
 *   node scripts/validate-bdm-for-store.mjs [--json] [--strict] <file.BDM|dir> [...]
 *
 * Requires `npm run build:electron` first (uses dist-electron/sdk/bdm-store-validator.js).
 * Reads real `.web.BDM` / `.flutter.BDM` ZIP archives with JSZip and checks manifest schema v3,
 * Store PR policy (tier/permissions/required/self-module), module.evc XVC header, file layout,
 * size limits, path safety, permission consistency and security patterns.
 *
 * Exit codes: 0 = all submittable, 1 = rejected/read error, 2 = usage, 3 = build missing.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');

function loadValidator() {
  const distPath = path.join(ROOT, 'dist-electron', 'sdk', 'bdm-store-validator.js');
  if (!fs.existsSync(distPath)) {
    return { error: `검증기 빌드 산출물이 없습니다: ${path.relative(ROOT, distPath)}\n먼저 "npm run build:electron"을 실행해 주세요.` };
  }
  try {
    return { validator: require(distPath) };
  } catch (err) {
    return { error: `검증기 모듈을 불러오지 못했습니다: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function printUsage() {
  console.log(
    [
      '사용법: node scripts/validate-bdm-for-store.mjs [옵션] <file.BDM|dir> [...]',
      '',
      '옵션:',
      '  --json      결과를 JSON으로 출력',
      '  --strict    경고(warn)가 하나라도 있으면 종료 코드 1',
      '  --help, -h  이 도움말 출력',
      '',
      '예시:',
      '  node scripts/validate-bdm-for-store.mjs handoffs/경로/*.web.BDM',
      '  node scripts/validate-bdm-for-store.mjs --json ./exports > report.json',
    ].join('\n')
  );
}

function collectBdmFiles(targetPath, out, depth = 0) {
  let stat;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return false;
  }
  if (stat.isFile()) {
    out.push(targetPath);
    return true;
  }
  if (!stat.isDirectory() || depth > 6) return false;
  let entries;
  try {
    entries = fs.readdirSync(targetPath, { withFileTypes: true });
  } catch {
    return false;
  }
  const sorted = entries
    .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of sorted) {
    const child = path.join(targetPath, entry.name);
    if (entry.isDirectory()) collectBdmFiles(child, out, depth + 1);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.bdm')) out.push(child);
  }
  return true;
}

async function readBdmArchive(JSZip, filePath) {
  const buf = fs.readFileSync(filePath);
  let zip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (err) {
    throw new Error(`ZIP 아카이브를 읽을 수 없습니다: ${err instanceof Error ? err.message : String(err)}`);
  }
  const entries = [];
  for (const [name, obj] of Object.entries(zip.files)) {
    const isDirectory = obj.dir === true || name.endsWith('/');
    if (isDirectory) {
      entries.push({ path: name, size: 0, isDirectory: true });
      continue;
    }
    const data = await obj.async('nodebuffer');
    const headBytes = Array.from(data.subarray(0, 16));
    const ext = path.posix.extname(name).toLowerCase();
    const base = path.posix.basename(name).toLowerCase();
    const looksText =
      data.length <= 8 * 1024 * 1024 &&
      !data.subarray(0, Math.min(1024, data.length)).includes(0) &&
      (['.json', '.js', '.mjs', '.html', '.htm', '.css', '.dart', '.txt', '.md', '.xml', '.svg', '.webmanifest'].includes(ext) ||
        base === 'manifest.json');
    entries.push({
      path: name,
      size: data.length,
      isDirectory: false,
      headBytes,
      ...(looksText ? { text: data.toString('utf8') } : {}),
    });
  }
  return { archiveBytes: buf.length, entries };
}

function formatDetailsKo(report) {
  const icons = { pass: 'PASS', warn: 'WARN', fail: 'FAIL' };
  const lines = [`=== 상세: ${report.fileName} — ${report.verdictKo}`];
  for (const check of report.checks) {
    lines.push(`  [${icons[check.status] ?? check.status}] ${check.id} · ${check.label}: ${check.detail}`);
  }
  if (report.recommendedStorePath) {
    lines.push(`  권장 Store PR 경로: ${report.recommendedStorePath}`);
  }
  if (report.errors.length > 0) lines.push(`  오류: ${report.errors.join(' | ')}`);
  if (report.warnings.length > 0) lines.push(`  경고: ${report.warnings.join(' | ')}`);
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const options = { json: false, strict: false, help: false };
  const paths = [];
  for (const arg of args) {
    if (arg === '--json') options.json = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('-')) {
      console.error(`알 수 없는 옵션입니다: ${arg}`);
      printUsage();
      process.exit(2);
    } else paths.push(arg);
  }
  if (options.help) {
    printUsage();
    process.exit(0);
  }
  if (paths.length === 0) {
    printUsage();
    process.exit(2);
  }

  const loaded = loadValidator();
  if (loaded.error) {
    console.error(loaded.error);
    process.exit(3);
  }
  const validator = loaded.validator;
  let JSZip;
  try {
    JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));
  } catch (err) {
    console.error(`JSZip을 불러오지 못했습니다: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(3);
  }

  const files = [];
  const readErrors = [];
  for (const p of paths) {
    const resolved = path.resolve(p);
    if (!fs.existsSync(resolved)) {
      readErrors.push(`파일/폴더를 찾을 수 없습니다: ${p}`);
      continue;
    }
    const found = [];
    const ok = collectBdmFiles(resolved, found);
    if (!ok) readErrors.push(`읽을 수 없는 경로입니다: ${p}`);
    else if (found.length === 0) readErrors.push(`.BDM 파일이 없습니다: ${p}`);
    else files.push(...found);
  }

  const uniqueFiles = Array.from(new Set(files)).sort((a, b) => a.localeCompare(b));
  const reports = [];
  for (const filePath of uniqueFiles) {
    try {
      const archive = await readBdmArchive(JSZip, filePath);
      const report = validator.validateBdmArchiveForStore({
        fileName: path.basename(filePath),
        archiveBytes: archive.archiveBytes,
        entries: archive.entries,
      });
      reports.push({ report, filePath });
    } catch (err) {
      readErrors.push(`${path.basename(filePath)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (options.json) {
    const payload = {
      generatedAt: new Date().toISOString(),
      files: reports.map(({ report, filePath }) => ({ path: filePath, ...report })),
      readErrors,
    };
    console.log(JSON.stringify(payload, null, 2));
  } else {
    if (reports.length > 0) {
      console.log(validator.formatBdmStoreValidationTableKo(reports.map((r) => r.report)));
      console.log('');
      for (const { report } of reports) {
        console.log(formatDetailsKo(report));
        console.log('');
      }
    }
    if (readErrors.length > 0) {
      console.error('읽기 오류:');
      for (const e of readErrors) console.error(`  - ${e}`);
    }
    if (reports.length > 0) {
      const submitted = reports.filter((r) => r.report.eligible).length;
      const autoMerge = reports.filter((r) => r.report.verdict === 'submittable-auto-merge').length;
      const review = reports.filter((r) => r.report.verdict === 'submittable-review').length;
      const rejected = reports.filter((r) => r.report.verdict === 'rejected').length;
      console.log(
        `요약: 총 ${reports.length}개 · 제출 가능 ${submitted}개 (자동 병합 ${autoMerge} · 관리자 검토 ${review}) · 제출 불가 ${rejected}개`
      );
    }
  }

  const anyFail = reports.some((r) => !r.report.eligible);
  const anyWarn = options.strict && reports.some((r) => r.report.warnings.length > 0 || r.report.checks.some((c) => c.status === 'warn'));
  process.exit(anyFail || anyWarn || readErrors.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(`검증기 실행 중 오류: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
