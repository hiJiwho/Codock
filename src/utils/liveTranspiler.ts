/**
 * Client-side Craft.js JSON -> Live Preview HTML & Flutter dart_eval preview transpiler.
 * Keeps the Studio's Live Preview and `main.dart` tab synced in real time without IPC lag.
 */

interface CraftNode {
  type: { resolvedName: string } | string;
  props: Record<string, unknown>;
  nodes?: string[];
}

type CraftTree = Record<string, CraftNode>;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeDart(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n');
}

function getType(node: CraftNode): string {
  return typeof node.type === 'string' ? node.type : node.type?.resolvedName || 'Container';
}

function parseTree(uiJson: string): CraftTree {
  try {
    const parsed = JSON.parse(uiJson);
    if (parsed && typeof parsed === 'object' && parsed.ROOT) return parsed as CraftTree;
  } catch {
    // ignore
  }
  return {
    ROOT: { type: { resolvedName: 'PageContainer' }, props: { background: '#0A0D14', padding: 20, gap: 12 }, nodes: [] },
  };
}

function renderHtmlNode(tree: CraftTree, nodeId: string): string {
  const node = tree[nodeId];
  if (!node) return '';
  const type = getType(node);
  const p = node.props || {};
  const compId = escapeHtml(String(p.compId || nodeId));
  const children = (node.nodes || []).map((id) => renderHtmlNode(tree, id)).join('\n');

  switch (type) {
    case 'PageContainer':
      return `<main id="${compId}" class="cd-page" style="background:${escapeHtml(String(p.background || '#0A0D14'))};padding:${Number(p.padding ?? 20)}px;gap:${Number(p.gap ?? 12)}px;">${children}</main>`;
    case 'RowBox':
      return `<div id="${compId}" class="cd-row" style="gap:${Number(p.gap ?? 12)}px;align-items:${escapeHtml(String(p.align || 'center'))};">${children}</div>`;
    case 'ColumnBox':
      return `<div id="${compId}" class="cd-col" style="gap:${Number(p.gap ?? 12)}px;">${children}</div>`;
    case 'CardBox':
      return `<section id="${compId}" class="cd-card" style="padding:${Number(p.padding ?? 16)}px;">${p.title ? `<h3 class="cd-card-title">${escapeHtml(String(p.title))}</h3>` : ''}${children}</section>`;
    case 'CodockText':
      return `<p id="${compId}" class="cd-text" style="font-size:${Number(p.fontSize ?? 16)}px;font-weight:${p.bold ? 700 : 400};color:${escapeHtml(String(p.color || '#F1F5F9'))};">${escapeHtml(String(p.text ?? '텍스트'))}</p>`;
    case 'CodockButton':
      return `<button id="${compId}" class="cd-btn cd-btn-${escapeHtml(String(p.variant || 'primary'))}">${escapeHtml(String(p.label ?? '버튼'))}</button>`;
    case 'CodockInput':
      return `<input id="${compId}" class="cd-input" type="${escapeHtml(String(p.inputType || 'text'))}" placeholder="${escapeHtml(String(p.placeholder ?? '입력하세요...'))}" value="${escapeHtml(String(p.defaultValue ?? ''))}" />`;
    case 'CodockBadge':
      return `<span id="${compId}" class="cd-badge" style="background:${escapeHtml(String(p.color || '#3B82F6'))};">${escapeHtml(String(p.text ?? 'LIVE'))}</span>`;
    case 'FreeCanvas':
      return `<div id="${compId}" class="cd-free-board" style="position:relative;width:100%;height:${Number(p.height ?? 360)}px;background:${escapeHtml(String(p.background || '#0B1220'))};border-radius:${Number(p.radius ?? 14)}px;overflow:hidden;">${children}</div>`;
    case 'FreeItem': {
      const tag = p.kind === 'button' ? 'button' : 'div';
      const bg = p.kind === 'button' ? '#3B82F6' : p.kind === 'text' ? 'transparent' : String(p.background || '#1E293B');
      return `<${tag} id="${compId}" style="position:absolute;left:${Number(p.x ?? 0)}px;top:${Number(p.y ?? 0)}px;width:${Number(p.width ?? 180)}px;height:${Number(p.height ?? 56)}px;background:${escapeHtml(bg)};color:${escapeHtml(String(p.color || '#F8FAFC'))};font-size:${Number(p.fontSize ?? 14)}px;border-radius:${Number(p.radius ?? 10)}px;border:none;display:flex;align-items:center;justify-content:center;">${escapeHtml(String(p.text ?? ''))}</${tag}>`;
    }
    default:
      return `<div id="${compId}">${children}</div>`;
  }
}

function stripTs(tsCode: string): string {
  return tsCode
    .replace(/^\s*import\s+type\s+.*?;\s*$/gm, '')
    .replace(/^\s*interface\s+\w+\s*\{[\s\S]*?\}\s*$/gm, '')
    .replace(/:\s*(string|number|boolean|void|any|unknown|Promise<[^>]+>|string\[\]|number\[\])\b/g, '')
    .replace(/\s+as\s+(string|number|boolean|any|unknown|HTMLElement|HTMLInputElement)\b/g, '');
}

export const DEFAULT_CODOCK_PREVIEW_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Pretendard','Segoe UI',system-ui,sans-serif; background: #0A0D14; color: #F1F5F9; min-height: 100vh; }
.cd-page { display: flex; flex-direction: column; min-height: 100vh; width: 100%; }
.cd-row { display: flex; flex-direction: row; flex-wrap: wrap; }
.cd-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.cd-card { background: #111827; border: 1px solid #1F2937; border-radius: 12px; display: flex; flex-direction: column; gap: 10px; }
.cd-card-title { font-size: 16px; font-weight: 700; color: #22D3EE; }
.cd-text { line-height: 1.5; }
.cd-btn { padding: 10px 18px; border-radius: 8px; border: none; font-size: 14px; font-weight: 600; cursor: pointer; width: fit-content; }
.cd-btn:active { transform: scale(0.98); }
`;

export function buildLiveHtmlBodyFromUiJson(uiJson: string): string {
  const tree = parseTree(uiJson);
  return renderHtmlNode(tree, 'ROOT');
}

export function buildLivePreviewHtml(projectId: string, projectName: string, uiJson: string, tsCode: string): string {
  const tree = parseTree(uiJson);
  const body = renderHtmlNode(tree, 'ROOT');
  const safeJs = stripTs(tsCode).replace(/<\/script>/gi, '<\\/script>');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(projectName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Pretendard','Segoe UI',system-ui,sans-serif; background: #0A0D14; color: #F1F5F9; min-height: 100vh; }
    .cd-page { display: flex; flex-direction: column; min-height: 100vh; width: 100%; }
    .cd-row { display: flex; flex-direction: row; flex-wrap: wrap; }
    .cd-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .cd-card { background: #111827; border: 1px solid #1F2937; border-radius: 12px; display: flex; flex-direction: column; gap: 10px; }
    .cd-card-title { font-size: 16px; font-weight: 700; color: #22D3EE; }
    .cd-text { line-height: 1.5; }
    .cd-btn { padding: 10px 18px; border-radius: 8px; border: none; font-size: 14px; font-weight: 600; cursor: pointer; width: fit-content; }
    .cd-btn:active { transform: scale(0.98); }
    .cd-btn-primary { background: #3B82F6; color: #fff; }
    .cd-btn-secondary { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
    .cd-btn-danger { background: #EF4444; color: #fff; }
    .cd-input { background: #0F172A; color: #F8FAFC; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; font-size: 14px; outline: none; width: 100%; }
    .cd-input:focus { border-color: #3B82F6; }
    .cd-badge { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; color: #fff; width: fit-content; }
    #__codock_toast { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); background: #1E293B; border: 1px solid #22D3EE; color: #fff; padding: 8px 16px; border-radius: 999px; font-size: 13px; font-weight: 600; opacity: 0; transition: opacity 0.2s; pointer-events: none; z-index: 9999; }
    #__codock_toast.show { opacity: 1; }
  </style>
</head>
<body>
${body}
<div id="__codock_toast"></div>
<script>
const codock = (() => {
  const KV_PREFIX = 'codock_preview_${escapeHtml(projectId)}_';
  let timer = null;
  return {
    runtime: 'codock-preview',
    toast(msg, level = 'info') {
      const el = document.getElementById('__codock_toast');
      if (el) {
        el.textContent = '[' + level.toUpperCase() + '] ' + msg;
        el.classList.add('show');
        clearTimeout(timer);
        timer = setTimeout(() => el.classList.remove('show'), 2600);
      }
      window.parent?.postMessage({ type: 'codock-preview-log', level, msg: String(msg) }, '*');
    },
    kv: {
      async get(k) { return localStorage.getItem(KV_PREFIX + k); },
      async set(k, v) { localStorage.setItem(KV_PREFIX + k, String(v)); },
      async remove(k) { localStorage.removeItem(KV_PREFIX + k); },
    },
    ui: {
      getText: (id) => document.getElementById(id)?.textContent ?? '',
      setText: (id, t) => { const el = document.getElementById(id); if (el) el.textContent = String(t); },
      getValue: (id) => document.getElementById(id)?.value ?? '',
      setValue: (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); },
      setVisible: (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; },
      onClick: (id, fn) => { document.getElementById(id)?.addEventListener('click', () => fn()); },
    },
    neis: {
      async getTodayMeals() { return ['친환경쌀밥', '미역국', '돈까스', '배추김치']; },
    },
  };
})();
window.addEventListener('DOMContentLoaded', async () => {
  try {
${safeJs}
  } catch (err) {
    codock.toast('실행 오류: ' + (err?.message || err), 'error');
  }
});
</script>
</body>
</html>`;
}

function hexToDartColor(hex: string, fallback = '0xFF0A0D14'): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `0xFF${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `0x${clean.toUpperCase()}`;
  return fallback;
}

function renderDartNode(tree: CraftTree, nodeId: string, indent = 8): string {
  const pad = ' '.repeat(indent);
  const node = tree[nodeId];
  if (!node) return `${pad}const SizedBox.shrink()`;
  const type = getType(node);
  const p = node.props || {};
  const compId = escapeDart(String(p.compId || nodeId));
  const children = (node.nodes || []).map((id) => renderDartNode(tree, id, indent + 4)).join(',\n');

  switch (type) {
    case 'PageContainer':
      return `${pad}Container(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#0A0D14'))}),\n${pad}  padding: const EdgeInsets.all(${Number(p.padding ?? 20)}.0),\n${pad}  child: SingleChildScrollView(\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}      children: [\n${children}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'RowBox':
      return `${pad}Wrap(\n${pad}  spacing: ${Number(p.gap ?? 12)}.0,\n${pad}  runSpacing: ${Number(p.gap ?? 12)}.0,\n${pad}  children: [\n${children}\n${pad}  ],\n${pad})`;
    case 'ColumnBox':
      return `${pad}Column(\n${pad}  crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}  children: [\n${children}\n${pad}  ],\n${pad})`;
    case 'CardBox':
      return `${pad}Card(\n${pad}  color: const Color(0xFF111827),\n${pad}  margin: const EdgeInsets.symmetric(vertical: 6),\n${pad}  child: Padding(\n${pad}    padding: const EdgeInsets.all(${Number(p.padding ?? 16)}.0),\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.start,\n${pad}      children: [\n${p.title ? `${pad}        const Text('${escapeDart(String(p.title))}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF22D3EE))),\n${pad}        const SizedBox(height: 8),\n` : ''}${children}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'CodockText':
      return `${pad}Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '텍스트'))}', style: const TextStyle(fontSize: ${Number(p.fontSize ?? 16)}.0, fontWeight: ${p.bold ? 'FontWeight.bold' : 'FontWeight.normal'}, color: Color(${hexToDartColor(String(p.color || '#F1F5F9'), '0xFFF1F5F9')})))`;
    case 'CodockButton': {
      const bg = p.variant === 'danger' ? '0xFFEF4444' : p.variant === 'secondary' ? '0xFF1E293B' : '0xFF3B82F6';
      return `${pad}ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: Colors.white), onPressed: () => _handleAction('${compId}'), child: const Text('${escapeDart(String(p.label ?? '버튼'))}'))`;
    }
    case 'CodockInput':
      return `${pad}TextField(style: const TextStyle(color: Colors.white), decoration: const InputDecoration(hintText: '${escapeDart(String(p.placeholder ?? '입력하세요...'))}', filled: true, fillColor: Color(0xFF0F172A), border: OutlineInputBorder()), onChanged: (v) => _inputValues['${compId}'] = v)`;
    case 'CodockBadge':
      return `${pad}Chip(backgroundColor: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}), label: const Text('${escapeDart(String(p.text ?? 'LIVE'))}', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)))`;
    default:
      return `${pad}const SizedBox.shrink()`;
  }
}

export function buildLiveFlutterDartPreview(projectName: string, uiJson: string): string {
  const tree = parseTree(uiJson);
  const body = renderDartNode(tree, 'ROOT', 8);
  return `// Auto-generated Flutter dart_eval preview (Bo-dock .flutter.BDM)
import 'package:flutter/material.dart';
import 'package:bodock_root/bridge.dart';

Widget buildModuleApp(Map<String, dynamic> params) => const _CodockGeneratedApp();
Widget buildWidget(Map<String, dynamic> params) => const _CodockGeneratedApp();

class _CodockGeneratedApp extends StatefulWidget {
  const _CodockGeneratedApp();
  @override
  State<_CodockGeneratedApp> createState() => _CodockGeneratedAppState();
}

class _CodockGeneratedAppState extends State<_CodockGeneratedApp> {
  final Map<String, String> _stateText = {};
  final Map<String, String> _inputValues = {};

  void _handleAction(String componentId) {
    bodockShowToast('Action: ' + componentId, 'info');
    setState(() => _stateText[componentId] = 'Triggered: ' + componentId);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0D14),
      appBar: AppBar(title: const Text('${escapeDart(projectName)}')),
      body:
${body},
    );
  }
}
`;
}
